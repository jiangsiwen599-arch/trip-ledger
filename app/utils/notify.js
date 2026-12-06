/**
 * 系统通知（iOS 本地通知）
 *
 * 只负责「把记账提醒排进系统通知中心」，不依赖服务器：
 * 用的是 UNUserNotificationCenter，由系统按时触发，App 没开也会响。
 *
 * 三种运行环境都要能安全加载：
 *   - 小程序：没有 window，直接降级（返回 unsupported）
 *   - 普通浏览器：没有 Capacitor，降级
 *   - iOS 壳：走 Capacitor 插件 LocalNotifications
 */

const ID_BASE = 9000; // 9000 预留给测试通知，9001+ 给正式排期
const ID_MAX = 9100;
const MAX_SCHEDULES = 60; // iOS 单 App 上限 64 条，留出余量
const HORIZON_DAYS = 60; // 有起止日期时，只预排未来 60 天，之后靠打开 App 续上

const TITLE = '记账提醒';
const BODY = '今天的账还没记，顺手补一笔吧。';

/* ---------------- 日期工具（不依赖 date.js，方便单测） ---------------- */

function dayStart(input) {
    const d = input instanceof Date ? input : new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(input, n) {
    const d = dayStart(input);
    d.setDate(d.getDate() + n);
    return d;
}

function addMonths(input, n) {
    const d = dayStart(input);
    const year = d.getFullYear();
    const month = d.getMonth() + n;
    const day = d.getDate();
    const target = new Date(year, month, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(day, last));
    return target;
}

function parseDay(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
    if (!m) {
        return null;
    }
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isNaN(d.getTime()) ? null : d;
}

function parseTime(text) {
    const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(text || ''));
    if (!m) {
        return { hour: 20, minute: 0 };
    }
    let hour = Number(m[1]);
    let minute = Number(m[2]);
    if (!(hour >= 0 && hour <= 23)) {
        hour = 20;
    }
    if (!(minute >= 0 && minute <= 59)) {
        minute = 0;
    }
    return { hour: hour, minute: minute };
}

/* ---------------- 排期计算（纯函数，可自测） ---------------- */

/**
 * 从 base 起，下一个符合「每周几 / 每月几号 / 每天」的日历时刻。
 * iOS 的重复触发器会在下一个匹配点触发，所以只要这个时刻不早于
 * 用户设的开始日期，就可以放心用一条重复通知，不必预排。
 */
function nextCalendarMatch(cycle, anchor, time, base) {
    const at = function (d) {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), time.hour, time.minute, 0, 0);
    };
    const start = dayStart(base);

    if (cycle === 'day') {
        const today = at(start);
        if (today.getTime() > base.getTime()) {
            return today;
        }
        return at(addDays(start, 1));
    }

    if (cycle === 'week') {
        const target = anchor.getDay();
        for (let i = 0; i < 8; i += 1) {
            const cand = at(addDays(start, i));
            if (cand.getDay() === target && cand.getTime() > base.getTime()) {
                return cand;
            }
        }
        return null;
    }

    const targetDay = anchor.getDate();
    let month = new Date(start.getFullYear(), start.getMonth(), 1);
    for (let i = 0; i < 14; i += 1) {
        const year = month.getFullYear();
        const mon = month.getMonth();
        const last = new Date(year, mon + 1, 0).getDate();
        if (targetDay <= last) {
            const cand = new Date(year, mon, targetDay, time.hour, time.minute, 0, 0);
            if (cand.getTime() > base.getTime()) {
                return cand;
            }
        }
        month = new Date(year, mon + 1, 1);
    }
    return null;
}

/**
 * 把提醒配置翻译成系统通知的排期。
 *
 * 返回值：
 *   mode = 'none'       未开启
 *   mode = 'repeating'  一条重复触发，永久有效（每天 / 每周 / 每月）
 *   mode = 'dated'      预排若干具体时间点（间隔 > 1 天、有结束日期、或开始日在未来）
 *
 * item 形态：
 *   { on: {hour, minute, weekday?, day?} }   → repeats: true
 *   { at: Date }                             → 一次性
 */
function buildPlans(reminder, now) {
    const cfg = reminder || {};
    const base = now instanceof Date ? now : new Date();

    if (!cfg.on) {
        return { mode: 'none', cycle: 'day', every: 1, items: [] };
    }

    const time = parseTime(cfg.time);
    const cycle = cfg.cycle === 'week' || cfg.cycle === 'month' ? cfg.cycle : 'day';
    const every = Math.max(1, Math.min(60, Number(cfg.every) || 1));
    const startDay = parseDay(cfg.startDate);
    const endDay = parseDay(cfg.endDate);

    // 周几 / 几号 需要一个锚点：有开始日期就按它，否则按今天
    const anchor = startDay || dayStart(base);

    // 重复触发好用的情况：间隔 1、没有结束日期，
    // 并且「下一个日历匹配点」不早于开始日期（否则会在开始日之前就响）。
    let repeatingSafe = every === 1 && !endDay;
    if (repeatingSafe && startDay) {
        const next = nextCalendarMatch(cycle, anchor, time, base);
        repeatingSafe = !!next && next.getTime() >= startDay.getTime();
    }

    if (repeatingSafe) {
        const on = { hour: time.hour, minute: time.minute };
        if (cycle === 'week') {
            on.weekday = anchor.getDay() + 1; // iOS: 1=周日 … 7=周六
        }
        if (cycle === 'month') {
            on.day = anchor.getDate();
        }
        return { mode: 'repeating', cycle: cycle, every: every, items: [{ on: on }] };
    }

    // 需要预排：从锚点往后走，只保留「晚于现在」且「不越过结束日期」的时间点
    const horizon = addDays(base, HORIZON_DAYS);
    const limit = endDay && endDay < horizon ? endDay : horizon;
    const today = dayStart(base);

    const items = [];
    let cursor = anchor;
    let guard = 0;

    while (cursor <= limit && guard < 800) {
        guard += 1;
        if (cursor >= today) {
            const at = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), time.hour, time.minute, 0, 0);
            if (at.getTime() > base.getTime()) {
                items.push({ at: at });
            }
        }
        if (cycle === 'day') {
            cursor = addDays(cursor, every);
        } else if (cycle === 'week') {
            cursor = addDays(cursor, 7 * every);
        } else {
            cursor = addMonths(cursor, every);
        }
        if (items.length >= MAX_SCHEDULES) {
            break;
        }
    }

    return { mode: 'dated', cycle: cycle, every: every, items: items.slice(0, MAX_SCHEDULES) };
}

/* ---------------- 插件桥 ---------------- */

function isNative() {
    if (typeof window === 'undefined') {
        return false;
    }
    const cap = window.Capacitor;
    if (!cap) {
        return false;
    }
    if (typeof cap.isNativePlatform === 'function') {
        return !!cap.isNativePlatform();
    }
    if (typeof cap.getPlatform === 'function') {
        return cap.getPlatform() !== 'web';
    }
    return false;
}

function bridge() {
    if (!isNative()) {
        return null;
    }
    const cap = window.Capacitor;

    // 官方推荐 registerPlugin；纯浏览器里它也会返回一个对象，
    // 所以前面先用 isNative 拦住，避免网页版被误判为「支持」。
    if (typeof cap.registerPlugin === 'function') {
        const plugin = cap.registerPlugin('LocalNotifications');
        if (plugin) {
            return plugin;
        }
    }
    if (cap.Plugins && cap.Plugins.LocalNotifications) {
        return cap.Plugins.LocalNotifications;
    }
    return null;
}

function supported() {
    return !!bridge();
}

function permission() {
    const p = bridge();
    if (!p) {
        return Promise.resolve('unsupported');
    }
    return Promise.resolve()
        .then(function () {
            return p.checkPermissions();
        })
        .then(function (res) {
            return (res && res.display) || 'prompt';
        })
        .catch(function () {
            return 'error';
        });
}

function request() {
    const p = bridge();
    if (!p) {
        return Promise.resolve('unsupported');
    }
    return permission().then(function (state) {
        if (state === 'granted') {
            return 'granted';
        }
        return Promise.resolve()
            .then(function () {
                return p.requestPermissions();
            })
            .then(function (res) {
                return (res && res.display) || 'denied';
            })
            .catch(function () {
                return 'error';
            });
    });
}

function cancelMine() {
    const p = bridge();
    if (!p) {
        return Promise.resolve();
    }
    return Promise.resolve()
        .then(function () {
            return p.getPending();
        })
        .then(function (res) {
            const list = (res && res.notifications) || [];
            const mine = list
                .filter(function (n) {
                    return n.id >= ID_BASE && n.id < ID_MAX;
                })
                .map(function (n) {
                    return { id: n.id };
                });
            if (!mine.length) {
                return null;
            }
            return p.cancel({ notifications: mine });
        })
        .catch(function () {
            return null;
        });
}

/**
 * 让系统通知跟当前设置保持一致。设置页每次改动都调它。
 * options.ask=false 时不弹权限框（用于 App 启动时静默续排）
 */
function sync(reminder, options) {
    const p = bridge();
    if (!p) {
        return Promise.resolve({ ok: false, reason: 'unsupported' });
    }
    const opts = options || {};
    const ask = opts.ask !== false;

    return (ask ? request() : permission()).then(function (state) {
        if (state !== 'granted') {
            return cancelMine().then(function () {
                return { ok: false, reason: state === 'denied' ? 'denied' : 'not-granted', permission: state };
            });
        }
        return cancelMine()
            .then(function () {
                const plan = buildPlans(reminder, new Date());
                if (!plan.items.length) {
                    return { ok: true, count: 0, mode: plan.mode };
                }
                const notifications = plan.items.map(function (item, index) {
                    const one = {
                        id: ID_BASE + index + 1,
                        title: TITLE,
                        body: BODY,
                        sound: 'default',
                        schedule: item.at ? { at: item.at } : { on: item.on, repeats: true },
                    };
                    return one;
                });
                return p.schedule({ notifications: notifications }).then(function () {
                    return { ok: true, count: notifications.length, mode: plan.mode, permission: 'granted' };
                });
            })
            .catch(function (err) {
                return { ok: false, reason: 'schedule-failed', message: String(err && err.message ? err.message : err) };
            });
    });
}

/** 发一条 6 秒后的测试通知，用来确认权限和通道都通 */
function sendTest() {
    const p = bridge();
    if (!p) {
        return Promise.resolve({ ok: false, reason: 'unsupported' });
    }
    return request().then(function (state) {
        if (state !== 'granted') {
            return { ok: false, reason: state === 'denied' ? 'denied' : 'not-granted', permission: state };
        }
        return p
            .schedule({
                notifications: [
                    {
                        id: ID_BASE,
                        title: TITLE,
                        body: '测试通知：收到这条，说明系统通知是通的。',
                        sound: 'default',
                        schedule: { at: new Date(Date.now() + 6000) },
                    },
                ],
            })
            .then(function () {
                return { ok: true };
            })
            .catch(function (err) {
                return { ok: false, reason: 'schedule-failed', message: String(err && err.message ? err.message : err) };
            });
    });
}

module.exports = {
    supported,
    permission,
    request,
    sync,
    sendTest,
    cancelMine,
    buildPlans,
    parseTime,
    ID_BASE,
    ID_MAX,
    MAX_SCHEDULES,
    HORIZON_DAYS,
    TITLE,
};
