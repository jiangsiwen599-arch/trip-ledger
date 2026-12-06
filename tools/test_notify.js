/**
 * 系统通知排期自测
 * 只测纯逻辑（buildPlans），不碰 Capacitor 插件。
 */

const notify = require('../app/utils/notify');

let pass = 0;
let fail = 0;

function check(name, ok, detail) {
    if (ok) {
        pass += 1;
        console.log('  ✓ ' + name);
    } else {
        fail += 1;
        console.log('  ✗ ' + name + (detail ? '  →  ' + detail : ''));
    }
}

function cfg(patch) {
    return Object.assign({ on: true, time: '20:00', cycle: 'day', every: 1, startDate: '', endDate: '' }, patch || {});
}

function hhmm(d) {
    return (
        d.getFullYear() +
        '-' +
        String(d.getMonth() + 1).padStart(2, '0') +
        '-' +
        String(d.getDate()).padStart(2, '0') +
        ' ' +
        String(d.getHours()).padStart(2, '0') +
        ':' +
        String(d.getMinutes()).padStart(2, '0')
    );
}

/* ---------- 1. 关闭 ---------- */
console.log('\n[1] 关闭状态');
{
    const plan = notify.buildPlans(cfg({ on: false }), new Date(2026, 11, 6, 22, 50));
    check('未开启不排任何通知', plan.mode === 'none' && plan.items.length === 0, plan.mode);
}

/* ---------- 2. 每天：一条重复触发 ---------- */
console.log('\n[2] 每天重复');
{
    const now = new Date(2026, 11, 6, 22, 50);
    const plan = notify.buildPlans(cfg(), now);
    check('模式是 repeating', plan.mode === 'repeating', plan.mode);
    check('只排 1 条（永远有效）', plan.items.length === 1, String(plan.items.length));
    check('时刻是 20:00', plan.items[0].on.hour === 20 && plan.items[0].on.minute === 0, JSON.stringify(plan.items[0].on));
    check('不带 weekday / day', plan.items[0].on.weekday === undefined && plan.items[0].on.day === undefined);
}

/* ---------- 3. 每周 / 每月 ---------- */
console.log('\n[3] 每周与每月');
{
    // 2026-12-07 是周一
    const monday = new Date(2026, 11, 7, 9, 0);
    const week = notify.buildPlans(cfg({ time: '09:00', cycle: 'week', startDate: '2026-12-07' }), monday);
    check('每周 → 仍是 1 条重复', week.mode === 'repeating' && week.items.length === 1);
    check('周一映射为 iOS weekday=2', week.items[0].on.weekday === 2, String(week.items[0].on.weekday));

    const month = notify.buildPlans(cfg({ time: '09:00', cycle: 'month', startDate: '2026-12-15' }), monday);
    check('每月 → 1 条重复', month.mode === 'repeating' && month.items.length === 1);
    check('日号是 15', month.items[0].on.day === 15, String(month.items[0].on.day));
}

/* ---------- 4. 隔天：必须预排 ---------- */
console.log('\n[4] 隔 2 天');
{
    const now = new Date(2026, 11, 6, 22, 50);
    const plan = notify.buildPlans(cfg({ every: 2 }), now);
    check('模式是 dated', plan.mode === 'dated', plan.mode);
    check('条目数在 1~60 之间', plan.items.length >= 1 && plan.items.length <= 60, String(plan.items.length));
    check('第一条晚于现在', plan.items[0].at.getTime() > now.getTime(), hhmm(plan.items[0].at));

    let stepOk = true;
    for (let i = 1; i < plan.items.length; i += 1) {
        const gap = (plan.items[i].at - plan.items[i - 1].at) / 86400000;
        if (Math.round(gap) !== 2) {
            stepOk = false;
            break;
        }
    }
    check('相邻两条正好相隔 2 天', stepOk);
    check('不超过 60 条（iOS 上限 64）', plan.items.length <= notify.MAX_SCHEDULES, String(plan.items.length));
}

/* ---------- 5. 起止日期 ---------- */
console.log('\n[5] 起止日期');
{
    const now = new Date(2026, 11, 6, 22, 50);
    const plan = notify.buildPlans(cfg({ startDate: '2026-12-10', endDate: '2026-12-16' }), now);
    check('有结束日期就走预排', plan.mode === 'dated', plan.mode);
    check('第一天是 12-10', hhmm(plan.items[0].at).slice(0, 10) === '2026-12-10', hhmm(plan.items[0].at));
    check('最后一天不越过 12-16', hhmm(plan.items[plan.items.length - 1].at).slice(0, 10) === '2026-12-16', hhmm(plan.items[plan.items.length - 1].at));
    check('共 7 条', plan.items.length === 7, String(plan.items.length));
    check('每天 20:00', plan.items[0].at.getHours() === 20 && plan.items[0].at.getMinutes() === 0);
}

/* ---------- 6. 开始日期在未来 ---------- */
console.log('\n[6] 未来开始日期');
{
    const now = new Date(2026, 11, 6, 22, 50);

    // 每天：下一个匹配点就在今晚，早于开始日期 → 必须预排，不能早响
    const daily = notify.buildPlans(cfg({ startDate: '2027-01-05' }), now);
    check('每天 + 未来开始 → 预排', daily.mode === 'dated', daily.mode);
    check('第一天正好是 2027-01-05', hhmm(daily.items[0].at).slice(0, 10) === '2027-01-05', hhmm(daily.items[0].at));

    // 每月 15 号、开始日 12-15：下一个匹配点就是 12-15，不早于开始日 → 重复触发可用
    const monthly = notify.buildPlans(cfg({ time: '09:00', cycle: 'month', startDate: '2026-12-15' }), now);
    check('每月 + 开始日正好是匹配日 → 仍用重复触发', monthly.mode === 'repeating', monthly.mode);

    // 每周三、开始日 12-15（周三）→ 下一个周三 12-09 早于开始日 → 预排
    const weekly = notify.buildPlans(cfg({ time: '09:00', cycle: 'week', startDate: '2026-12-15' }), now);
    check('每周 + 匹配点早于开始日 → 预排', weekly.mode === 'dated', weekly.mode);
    check('每周预排首条是 12-15', hhmm(weekly.items[0].at).slice(0, 10) === '2026-12-15', hhmm(weekly.items[0].at));
}

/* ---------- 7. 时间点已过 / 未到 ---------- */
console.log('\n[7] 今天的时刻');
{
    const late = new Date(2026, 11, 6, 22, 50);
    const plan1 = notify.buildPlans(cfg({ every: 2 }), late);
    check('22:50 时不排今天 20:00', hhmm(plan1.items[0].at).slice(0, 10) !== '2026-12-06', hhmm(plan1.items[0].at));

    const early = new Date(2026, 11, 6, 8, 0);
    const plan2 = notify.buildPlans(cfg({ every: 2 }), early);
    check('08:00 时今天 20:00 要排上', hhmm(plan2.items[0].at).slice(0, 10) === '2026-12-06', hhmm(plan2.items[0].at));
}

/* ---------- 8. 月末钳位 ---------- */
console.log('\n[8] 月末');
{
    const now = new Date(2027, 0, 31, 9, 0); // 2027-01-31
    const plan = notify.buildPlans(cfg({ time: '21:00', cycle: 'month', every: 2, startDate: '2027-01-31' }), now);
    check('按月间隔 2 走预排', plan.mode === 'dated', plan.mode);
    const days = plan.items.map((it) => hhmm(it.at).slice(0, 10));
    check('1-31 之后是 3-31（跳过不存在的日子）', days.indexOf('2027-03-31') > -1, days.slice(0, 4).join(', '));
    const hasBad = days.some((d) => d.endsWith('-02-31') || d.endsWith('-04-31'));
    check('没有凭空造出 2 月 31 日', !hasBad, days.join(', '));
}

/* ---------- 9. 时间解析容错 ---------- */
console.log('\n[9] 时间解析');
{
    check('非法时间退回 20:00', notify.parseTime('abc').hour === 20);
    check('空值退回 20:00', notify.parseTime('').minute === 0);
    check('25 点被纠正', notify.parseTime('25:00').hour === 20);
    check('合法时间原样', notify.parseTime('07:35').hour === 7 && notify.parseTime('07:35').minute === 35);
}

/* ---------- 10. 非 iOS 环境降级 ---------- */
console.log('\n[10] 环境降级');
{
    check('node 里 supported() 为 false', notify.supported() === false);
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项\n');
process.exit(fail === 0 ? 0 : 1);
