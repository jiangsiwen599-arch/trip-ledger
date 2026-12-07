// 本地逻辑自测：stub 掉 wx，跑一遍记账 → 汇总 → 打包报销
const path = require('path');
const memory = {};

global.wx = {
    getStorageSync(key) {
        return memory[key] === undefined ? '' : memory[key];
    },
    setStorageSync(key, value) {
        memory[key] = value;
    },
    removeStorageSync(key) {
        delete memory[key];
    },
    getStorageInfoSync() {
        return { keys: Object.keys(memory) };
    },
};

const BASE = path.join(__dirname, '..', 'app', 'utils');
const money = require(path.join(BASE, 'money.js'));
const dateUtil = require(path.join(BASE, 'date.js'));
const store = require(path.join(BASE, 'store.js'));
const ledger = require(path.join(BASE, 'ledger.js'));
const expenseUtil = require(path.join(BASE, 'expense.js'));

let pass = 0;
let fail = 0;

function check(name, actual, expected) {
    const ok = String(actual) === String(expected);
    if (ok) {
        pass += 1;
    } else {
        fail += 1;
        console.log('  ✗ ' + name + '  期望 ' + expected + '，实际 ' + actual);
    }
}

console.log('== 金额大写 ==');
check('856 元', money.toChinese(85600), '捌佰伍拾陆元整');
check('100 元', money.toChinese(10000), '壹佰元整');
check('0 元', money.toChinese(0), '零元整');
check('101 元', money.toChinese(10100), '壹佰零壹元整');
check('1234.56', money.toChinese(123456), '壹仟贰佰叁拾肆元伍角陆分');
check('0.05', money.toChinese(5), '伍分');
check('0.55', money.toChinese(55), '伍角伍分');
check('10000 元', money.toChinese(1000000), '壹万元整');
check('1000000 元', money.toChinese(100000000), '壹佰万元整');
check('格式化', money.format(123456), '1,234.56');
check('输入转分', money.inputToCents('128.5'), 12850);
check('分转输入', money.centsToInput(12850), '128.50');

console.log('== 日期 ==');
check('天数含首尾', dateUtil.dayCount('2026-12-01', '2026-12-06'), 6);
check('同一天', dateUtil.dayCount('2026-12-01', '2026-12-01'), 1);
check('前一天', dateUtil.addDays('2026-12-01', -1), '2026-11-30');
check('跨月', dateUtil.addDays('2026-03-01', -1), '2026-02-28');

// 用相对日期，保证测试与运行当天无关
const d1 = dateUtil.addDays(dateUtil.today(), -2);
const d2 = dateUtil.addDays(dateUtil.today(), -1);
const d3 = dateUtil.today();

console.log('== 记流水 ==');
const seed = [
    { id: 'l1', date: d1, category: 'train', amountCents: 27950, fromPlace: '郑州东', toPlace: '渭南', vehicleNo: 'G1234', createdAt: 1, photoCount: 1 },
    { id: 'l2', date: d1, category: 'taxi', amountCents: 1800, fromPlace: '渭南站', toPlace: '中心医院', createdAt: 2, photoCount: 0 },
    { id: 'l3', date: d2, category: 'hotel', amountCents: 33600, city: '渭南', hotelName: '如家', nights: 2, unitPriceCents: 16800, createdAt: 3, photoCount: 2 },
    { id: 'l4', date: d2, category: 'taxi', amountCents: 2200, fromPlace: '医院', toPlace: '酒店', createdAt: 4, photoCount: 0 },
    { id: 'l5', date: d3, category: 'train', amountCents: 31500, fromPlace: '渭南', toPlace: '西安北', vehicleNo: 'G2001', createdAt: 5, photoCount: 1 },
];
seed.forEach(function (leg) {
    store.legStore.create(Object.assign({}, leg));
});

const stored = store.legStore.list().data;
check('存了 5 笔', stored.length, 5);

const place = ledger.currentPlace(stored);
check('当前位置', place.place, '西安北');

const streak = ledger.tripStreak(stored, '郑州');
check('连续出差天数', streak.days, 3);
check('在途', streak.active, true);

const homeStreak = ledger.tripStreak(stored, '西安');
check('回到常驻地即结束', homeStreak.arrivedHome, true);
check('已归不算在途', homeStreak.active, false);
check('已归仍保留天数', homeStreak.days, 3);

const sum = expenseUtil.summarize(stored);
check('合计金额', sum.totalText, '970.50');
check('大写', sum.upperText, '玖佰柒拾元伍角');
check('票据张数', sum.photoCount, 4);

const groups = expenseUtil.groupByDate(stored);
check('分组数', groups.length, 3);
check('首组日期（倒序）', groups[0].date, d3);
check('首组小计', groups[0].totalText, '315.00');
check('中间组小计', groups[1].totalText, '358.00');

console.log('== 每天的排序：补贴在最前 ==');
const mix = [
    { id: 's1', date: d2, category: 'subsidy', amountCents: 4500, days: 1, perDayCents: 4500, city: '渭南', createdAt: 9 },
    { id: 's2', date: d2, category: 'taxi', amountCents: 2200, fromPlace: '医院', toPlace: '酒店', createdAt: 4 },
    { id: 's3', date: d2, category: 'meal', amountCents: 2600, note: '午饭', createdAt: 5 },
];
const mixed = expenseUtil.groupByDate(mix)[0].items;
check('补贴排当天第一（录入最晚也是第一）', mixed[0].category, 'subsidy');
check('其余按录入先后', mixed[1].category, 'taxi');
check('餐饮压后', mixed[2].category, 'meal');

console.log('== 打包报销 ==');
const picked = ledger.pickRange(stored, d1, d2);
check('区间命中', picked.length, 4);

const pickedSum = expenseUtil.summarize(picked);
check('区间金额', pickedSum.totalText, '655.50');

const report = {
    id: 'r1',
    from: d1,
    to: d2,
    legIds: picked.map(function (leg) { return leg.id; }),
    totalCents: pickedSum.totalCents,
    status: 'draft',
    createdAt: Date.now(),
};
store.reportStore.create(report);

const pending = ledger.pendingLegs(stored, store.reportStore.list().data);
check('打包后剩余待报', pending.length, 1);
check('剩余金额', expenseUtil.summarize(pending).totalText, '315.00');

const routes = ledger.recentRoutes(stored, 5);
check('线路条首段', routes[0].from + '→' + routes[0].to, '郑州东→渭南');
check('线路条末段', routes[routes.length - 1].from + '→' + routes[routes.length - 1].to, '渭南→西安北');

const yearSum = ledger.yearSummary(stored, Number(d3.slice(0, 4)));
check('年度合计', yearSum.totalText, '970.50');
check('年度在途天数', yearSum.activeDays, 3);
check('月份柱子 12 根', yearSum.months.length, 12);

console.log('== 设置 ==');
store.saveSettings({ ownerName: '花开花落', department: '检验科' });
check('报销人', store.getSettings().ownerName, '花开花落');
check('补贴只有一个标准', store.getSettings().subsidyPerDayCents, 8000);

// 老版本按档位数组存，读出来应该只留第一档金额
global.wx.setStorageSync('ledger.settings.v1', {
    ownerName: '旧数据',
    subsidyStandards: [
        { id: 'std-1', name: '普通城市', amountCents: 6500 },
        { id: 'std-2', name: '省会', amountCents: 12000 },
    ],
});
const migrated = store.getSettings();
check('老档位数据迁移成单一标准', migrated.subsidyPerDayCents, 6500);
check('迁移后不再有档位数组', migrated.subsidyStandards === undefined, true);
store.saveSettings({ ownerName: '花开花落', department: '检验科', subsidyPerDayCents: 8000 });

console.log('== 票据独立存储 ==');
store.savePhotos('l1', ['data:image/jpeg;base64,AAAA']);
check('照片写入独立 key', store.getPhotos('l1').length, 1);
check('流水里不存照片本体', JSON.stringify(store.legStore.getById('l1').data).indexOf('base64'), -1);

console.log('== 住宿跨天（一张票管一段） ==');
// 3 天前入住、住 2 晚；中间那天没有任何别的记录，全靠住宿撑着
const hDate = dateUtil.addDays(dateUtil.today(), -3);
const hLeg = {
    id: 'h1', date: hDate, category: 'hotel', amountCents: 50000,
    nights: 2, unitPriceCents: 25000, city: '渭南', hotelName: '如家', createdAt: 1, photoCount: 1,
};
check('离店日 = 入住日 + 晚数', ledger.hotelEndDate(hLeg), dateUtil.addDays(hDate, 2));
check('覆盖两晚（不舍离店日）', ledger.hotelCoverDays(hLeg).length, 2);
check('区间末日是最后一晚', ledger.spanOf(hLeg).end, dateUtil.addDays(hDate, 1));

const hotelChain = [
    hLeg,
    { id: 'h2', date: dateUtil.addDays(dateUtil.today(), -1), category: 'train', amountCents: 10000, fromPlace: '渭南', toPlace: '西安', createdAt: 2, photoCount: 1 },
];
check('住宿把空缺的一天补上，链不断', ledger.tripStreak(hotelChain, '').days, 3);
check('住宿金额只算一次（不按晚数重复）', ledger.tripStreak(hotelChain, '').totalCents, 60000);

// 对照：同样两条日期，没有住宿覆盖时中间那天是空的，链就断了
const brokenChain = [
    { id: 'b1', date: hDate, category: 'taxi', amountCents: 50000, fromPlace: 'A', toPlace: 'B', createdAt: 1 },
    { id: 'b2', date: dateUtil.addDays(dateUtil.today(), -1), category: 'train', amountCents: 10000, fromPlace: '渭南', toPlace: '西安', createdAt: 2 },
];
check('没有住宿覆盖就断链（证明住宿确实在撑链）', ledger.tripStreak(brokenChain, '').days, 1);

// 跨月住宿：11/30 入住 2 晚，12/2 离店
const crossLeg = { id: 'h3', date: '2026-11-30', category: 'hotel', amountCents: 40000, nights: 2, unitPriceCents: 20000, city: '西安', createdAt: 3 };
check('老数据没 endDate 也能推离店日', ledger.hotelEndDate(crossLeg), '2026-12-02');
check('框 12/1 也能把跨月住宿框进来', ledger.pickRange([crossLeg], '2026-12-01', '2026-12-01').length, 1);
check('框 11/1~11/29 不该误抓', ledger.pickRange([crossLeg], '2026-11-01', '2026-11-29').length, 0);
check('单据日期列用短区间', expenseUtil.decorate(crossLeg).spanShort, '11/30-12/01');
check('住宿副标题带退房日', expenseUtil.decorate(crossLeg).subtitle.indexOf('退房') >= 0, true);

const hotelGroup = expenseUtil.groupByDate([hLeg])[0];
check('组头统计住宿晚数', hotelGroup.hotelNights, 2);

console.log('== 备份与清空 ==');
const backup = store.exportAll();
check('备份含 5 笔', backup.legs.length, 5);
store.clearAll();
check('清空后流水为 0', store.legStore.list().data.length, 0);
check('清空后照片也清掉', store.getPhotos('l1').length, 0);
store.importAll(backup);
check('导入恢复 5 笔', store.legStore.list().data.length, 5);

console.log('== 周期：下一次到期 ==');
const recurring = require(path.join(BASE, 'recurring.js'));
check('每天：下一次就是当天', recurring.occurrenceOnOrAfter('2026-12-01', 'day', 1, '2026-12-06'), '2026-12-06');
check('每 2 天：12/06 不在节奏上，落到 12/07', recurring.occurrenceOnOrAfter('2026-12-01', 'day', 2, '2026-12-06'), '2026-12-07');
check('每周：11/25 起，下一次 12/09', recurring.occurrenceOnOrAfter('2026-11-25', 'week', 1, '2026-12-06'), '2026-12-09');
check('每月 31 号：3 月落回 31 号', recurring.occurrenceOnOrAfter('2026-01-31', 'month', 1, '2026-03-01'), '2026-03-31');
check('每月 31 号：2 月钳到 28 号', recurring.occurrenceOnOrAfter('2026-01-31', 'month', 1, '2026-02-01'), '2026-02-28');
check('周期文案：每天', recurring.cycleText('day', 1), '每天');
check('周期文案：每 2 周', recurring.cycleText('week', 2), '每 2 周');

console.log('== 周期账单：到期与已交 ==');
const bill = { mode: 'recurring', cycle: 'month', every: 1, anchor: '2026-12-01', name: '电费', amountCents: 12000 };
check('12/06 看 12 月的账：已经过点了', recurring.billStatus(bill, '2026-12-06').key, 'overdue');
check('到期日就是今天', recurring.billStatus(bill, '2026-12-01').key, 'due');
check('还差两天：三天内算快到了', recurring.billStatus(bill, '2026-11-28').key, 'soon');
check('交过之后自动推到下月', recurring.billNextDue({ mode: 'recurring', cycle: 'month', every: 1, anchor: '2026-12-01', lastPaidDate: '2026-12-03' }), '2027-01-01');
check('上期没交就如实显示逾期，不悄悄跳月', recurring.billNextDue({ mode: 'recurring', cycle: 'month', every: 1, anchor: '2026-12-01' }), '2026-12-01');
check('过了结束日就不再有下次', recurring.billNextDue({ mode: 'recurring', cycle: 'month', every: 1, anchor: '2026-12-01', endDate: '2026-12-31', lastPaidDate: '2026-12-03' }), '');

console.log('== 房租：一次性付、摊到天 ==');
const rent = { mode: 'upfront', amountCents: 1200000, startDate: '2026-12-01', endDate: '2027-11-30' };
check('租期 365 天', recurring.upfrontInfo(rent).days, 365);
check('日均 32.88', recurring.upfrontInfo(rent).dailyText, '32.88');
check('12 月摊 31 天 = 1,019.18', recurring.upfrontMonthShare(rent, '2026-12').text, '1,019.18');
check('11 月不在租期，摊 0', recurring.upfrontMonthShare(rent, '2026-11').text, '0.00');
check('租期结束那个月只摊到 30 号', recurring.upfrontMonthShare(rent, '2027-11').days, 30);

console.log('== 记账提醒：按天 / 周 / 月 ==');
const rem = { on: true, time: '20:00', cycle: 'day', every: 1, startDate: '2026-12-01', endDate: '' };
check('每天都提醒', recurring.reminderHit(rem, '2026-12-06'), true);
check('开始日之前不提醒', recurring.reminderHit(rem, '2026-11-30'), false);
check('每周：12/09 命中', recurring.reminderHit({ on: true, cycle: 'week', every: 1, startDate: '2026-12-02' }, '2026-12-09'), true);
check('每周：12/10 不命中', recurring.reminderHit({ on: true, cycle: 'week', every: 1, startDate: '2026-12-02' }, '2026-12-10'), false);
check('每月：12/01 命中', recurring.reminderHit({ on: true, cycle: 'month', every: 1, startDate: '2026-12-01' }, '2027-01-01'), true);
check('过了结束日不再提醒', recurring.reminderHit({ on: true, cycle: 'day', every: 1, startDate: '2026-12-01', endDate: '2026-12-05' }, '2026-12-06'), false);
check('关掉就不提醒', recurring.reminderHit({ on: false, cycle: 'day', every: 1 }, '2026-12-06'), false);
check('提醒摘要', recurring.reminderSummary(rem), '每天 · 20:00 · 12/01 起');

console.log('== 驻场补贴：自动补记 ==');
const autoSettings = {
    subsidyPerDayCents: 8000,
    autoSubsidy: { on: true, place: '渭南', startDate: '2026-12-01', endDate: '', skipDates: [] },
};
const autoPlan = recurring.autoSubsidyPlan([], autoSettings, '2026-12-06');
check('12/01 到今天补 6 天', autoPlan.items.length, 6);
check('从开始日补起', autoPlan.items[0].date, '2026-12-01');
check('按每天标准记', autoPlan.items[0].amountCents, 8000);
check('带自动标记，方便识别', autoPlan.items[0].auto, true);
check('已经有补贴记录的那天不重复补', recurring.autoSubsidyPlan(
    [{ id: 'x', date: '2026-12-03', category: 'subsidy', amountCents: 8000 }], autoSettings, '2026-12-06'
).items.length, 5);
// 手记一笔「天数 4」的补贴占 4 天，这 4 天都不该再补，否则翻倍
check('一笔顶 4 天的补贴，那 4 天都不重复补', recurring.autoSubsidyPlan(
    [{ id: 'y', date: '2026-12-01', category: 'subsidy', amountCents: 32000, days: 4 }], autoSettings, '2026-12-06'
).items.length, 2);
check('多天补贴的区间按天数算', ledger.spanOf({ date: '2026-12-01', category: 'subsidy', days: 4 }).end, '2026-12-04');
check('单天补贴仍是单日', ledger.spanOf({ date: '2026-12-01', category: 'subsidy', days: 1 }).end, '2026-12-01');
check('手动删掉的日期不再补', recurring.autoSubsidyPlan([], {
    subsidyPerDayCents: 8000,
    autoSubsidy: { on: true, place: '渭南', startDate: '2026-12-01', endDate: '', skipDates: ['2026-12-04'] },
}, '2026-12-06').items.length, 5);
check('结束日之后不再补', recurring.autoSubsidyPlan([], {
    subsidyPerDayCents: 8000,
    autoSubsidy: { on: true, place: '渭南', startDate: '2026-12-01', endDate: '2026-12-03' },
}, '2026-12-06').items.length, 3);
check('没开就不补', recurring.autoSubsidyPlan([], {
    subsidyPerDayCents: 8000,
    autoSubsidy: { on: false, place: '渭南', startDate: '2026-12-01' },
}, '2026-12-06').items.length, 0);
check('没填地点就不补', recurring.autoSubsidyPlan([], {
    subsidyPerDayCents: 8000,
    autoSubsidy: { on: true, place: '', startDate: '2026-12-01' },
}, '2026-12-06').items.length, 0);

// 开始日填在很久以前时，92 天上限要从今天往前数。
// 从开始日往后数的话，窗口永远卡在开头那 92 天，今天这一笔反而补不进来。
console.log('== 补记上限：窗口跟着今天走 ==');
const longPlan = recurring.autoSubsidyPlan([], {
    subsidyPerDayCents: 8000,
    autoSubsidy: { on: true, place: '渭南', startDate: '2026-01-01', endDate: '' },
}, '2026-12-06');
check('长区间被截到 92 天', longPlan.capped, true);
check('末日就是今天', longPlan.items[longPlan.items.length - 1].date, '2026-12-06');
check('窗口从今天往前数 91 天', longPlan.items[0].date, '2026-09-06');
check('生成天数 = 92 减去法定节假日', longPlan.items.length, 92 - longPlan.skippedHolidays.length);
check('国庆那几天没记', longPlan.skippedHolidays.some(function (item) {
    return item.day === '2026-10-01';
}), true);

console.log('== 自动补记落库：只补一次 ==');
store.saveSettings({ subsidyPerDayCents: 8000 });
store.saveSettings({ autoSubsidy: { on: true, place: '渭南', startDate: '2026-12-01', endDate: '' } });
const beforeSync = store.legStore.list().data.length;
const sync1 = recurring.syncAutoSubsidy(store, '2026-12-06');
check('第一次补 6 笔', sync1.added, 6);
check('流水多了 6 笔', store.legStore.list().data.length, beforeSync + 6);
const sync2 = recurring.syncAutoSubsidy(store, '2026-12-06');
check('再跑一次不重复补', sync2.added, 0);
check('流水还是那么多', store.legStore.list().data.length, beforeSync + 6);
check('补出来的记录带「渭南」', store.legStore.list().data[store.legStore.list().data.length - 1].city, '渭南');

console.log('== 备份与清空（含账单） ==');
store.billStore.create({ id: 'b1', name: '电费', mode: 'recurring', cycle: 'month', every: 1, anchor: '2026-12-01', amountCents: 12000 });
check('备份带上账单', store.exportAll().bills.length, 1);
store.clearAll();
check('清空后账单也清掉', store.billStore.list().data.length, 0);

console.log('== 报销单分页 ==');
const paging = require(path.join(BASE, 'paging.js'));
check('13 笔正好一页', paging.pageSizes(13).join(','), '13');
check('14 笔切两页且不出现孤行', paging.pageSizes(14).join(','), '5,9');
check('60 笔四页', paging.pageSizes(60).join(','), '19,19,9,13');
check('0 笔没有页', paging.pageSizes(0).length, 0);
[1, 5, 13, 14, 19, 20, 38, 60, 137, 200].forEach(function (n) {
    const sizes = paging.pageSizes(n);
    check(n + ' 笔：行数不丢', sizes.reduce(function (a, b) { return a + b; }, 0), n);
    check(n + ' 笔：末页不超容量', sizes[sizes.length - 1] <= paging.LAST_ROWS, true);
    const midOk = sizes.slice(0, -1).every(function (s) { return s <= paging.MID_ROWS && s >= 5; });
    check(n + ' 笔：中间页都在 5~' + paging.MID_ROWS + ' 行', midOk, true);
});
const pageStruct = paging.buildPages(new Array(60).fill({ date: 'x' }), 0);
check('60 笔算成 4 页', pageStruct.length, 4);
check('末页标记只有一页', pageStruct.filter(function (p) { return p.isLast; }).length, 1);
check('第一页 offset 为 0', pageStruct[0].offset, 0);
check('第二页 offset 承接 19 行', pageStruct[1].offset, 19);

console.log('== 报销单科目小计 ==');
const subjectLegs = [
    { category: 'train', amountCents: 55300 },
    { category: 'flight', amountCents: 120000 },
    { category: 'taxi', amountCents: 3500 },
    { category: 'hotel', amountCents: 88000 },
    { category: 'housing', amountCents: 500000 },
    { category: 'subsidy', amountCents: 8000 },
    { category: 'meal', amountCents: 2600 },
    { category: 'other', amountCents: 1000 },
];
const subjects = paging.subjectSummary(subjectLegs);
const subjectOf = {};
subjects.forEach(function (item) {
    subjectOf[item.key] = item.cents;
});
check('城市间交通费 = 高铁 + 飞机', subjectOf.transport, 175300);
check('住宿费 = 住宿 + 房租', subjectOf.hotel, 588000);
check('市内交通费 = 打车', subjectOf.city, 3500);
check('伙食补助费 = 补贴', subjectOf.meal, 8000);
check('其他 = 餐饮 + 其他', subjectOf.other, 3600);
check('五项小计加起来等于总额', Object.keys(subjectOf).reduce(function (a, k) { return a + subjectOf[k]; }, 0), 778400);
check('科目固定 5 个，零金额也留着', subjects.length, 5);
check('没花的科目标 empty', paging.subjectSummary([{ category: 'taxi', amountCents: 100 }]).filter(function (i) { return i.empty; }).length, 4);
check('没登记过的类别兜到「其他」', paging.subjectKeyOf('外星费用'), 'other');
check('餐饮不冒充伙食补助', paging.subjectKeyOf('meal'), 'other');

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
