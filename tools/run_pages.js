// 页面生命周期冒烟测试：stub 掉 wx 和 Page，把每个页面的 onLoad / onShow 真跑一遍
// 目的：抓 this 绑定错误、读空数据、字段拼错这类「只在渲染时才炸」的问题
const path = require('path');
const memory = {};

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

// 假的 2D canvas：把孩子画上去的文字全记下来，用来验证单据真的画了该画的东西
let ctxTexts = [];
const fakeCtx = {
    fillStyle: '',
    font: '',
    textAlign: '',
    fillText(text) {
        ctxTexts.push(String(text));
    },
    measureText(text) {
        return { width: String(text).length * 23 };
    },
    fillRect() {},
    clearRect() {
        ctxTexts.length = 0;
    },
};
const fakeCanvas = {
    width: 0,
    height: 0,
    getContext() {
        return fakeCtx;
    },
};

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
        return { keys: Object.keys(memory), currentSize: 0, limitSize: 10240 };
    },
    showToast() {},
    showModal(options) {
        if (options && typeof options.success === 'function') {
            options.success({ confirm: false, cancel: true });
        }
    },
    showActionSheet() {},
    chooseMedia() {},
    compressImage() {},
    previewImage() {},
    navigateTo() {},
    navigateBack() {},
    switchTab() {},
    stopPullDownRefresh() {},
    setClipboardData(options) {
        if (options && typeof options.success === 'function') {
            options.success();
        }
    },
    createSelectorQuery() {
        const chain = {
            in() { return chain; },
            select() { return chain; },
            fields() { return chain; },
            exec(cb) {
                if (typeof cb === 'function') {
                    cb([{ node: fakeCanvas, width: 690, height: 976 }]);
                }
            },
        };
        return chain;
    },
    getFileSystemManager() {
        return {
            readFile(options) {
                if (options && typeof options.fail === 'function') {
                    options.fail({});
                }
            },
        };
    },
    canvasToTempFilePath(options) {
        if (options && typeof options.success === 'function') {
            options.success({ tempFilePath: 'wxfile://tmp-report.jpg' });
        }
    },
    saveImageToPhotosAlbum(options) {
        if (options && typeof options.success === 'function') {
            options.success();
        }
    },
};

let captured = null;
global.Page = function (config) {
    captured = config;
};
global.getApp = function () {
    return { globalData: {} };
};

const BASE = path.join(__dirname, '..', 'app');
const store = require(path.join(BASE, 'utils', 'store.js'));
const dateUtil = require(path.join(BASE, 'utils', 'date.js'));
const recurring = require(path.join(BASE, 'utils', 'recurring.js'));

// 先把数据准备好，页面才会走到「有数据」的那些分支（空数据分支掩盖问题）
const today = dateUtil.today();
const seedLegs = [
    { id: 'smoke-l1', date: dateUtil.addDays(today, -2), category: 'train', amountCents: 27950, fromPlace: '郑州东', toPlace: '渭南', vehicleNo: 'G1234', createdAt: 1, photoCount: 1 },
    { id: 'smoke-l2', date: dateUtil.addDays(today, -1), category: 'hotel', amountCents: 33600, city: '渭南', hotelName: '如家', nights: 2, unitPriceCents: 16800, endDate: dateUtil.addDays(today, 1), createdAt: 2, photoCount: 2 },
    { id: 'smoke-l3', date: today, category: 'taxi', amountCents: 2200, fromPlace: '酒店', toPlace: '中心医院', createdAt: 3, photoCount: 0 },
    { id: 'smoke-l4', date: today, category: 'subsidy', amountCents: 16000, days: 2, perDayCents: 8000, standardName: '普通城市', city: '渭南', createdAt: 4, photoCount: 0 },
];
seedLegs.forEach(function (leg) {
    store.legStore.create(clone(leg));
});
store.reportStore.create({
    id: 'smoke-r1',
    from: dateUtil.addDays(today, -2),
    to: dateUtil.addDays(today, -1),
    title: '差旅费',
    legIds: ['smoke-l1'],
    totalCents: 27950,
    status: 'draft',
    createdAt: Date.now(),
});

function makeInstance(config, route) {
    const inst = {};
    Object.keys(config).forEach(function (key) {
        inst[key] = config[key];
    });
    inst.data = clone(config.data || {});
    inst.route = route;
    inst.setData = function (patch, callback) {
        if (patch && typeof patch === 'object') {
            Object.keys(patch).forEach(function (key) {
                inst.data[key] = patch[key];
            });
        }
        if (typeof callback === 'function') {
            callback();
        }
    };
    return inst;
}

const PAGES = [
    { name: '流水（首页）', file: 'pages/index/index.js', options: {} },
    { name: '记一笔（新建）', file: 'pages/entry/entry.js', options: { category: 'hotel' } },
    { name: '记一笔（编辑住宿）', file: 'pages/entry/entry.js', options: { id: 'smoke-l2' } },
    { name: '报销（列表）', file: 'pages/reports/reports.js', options: {} },
    { name: '报销单', file: 'pages/report/report.js', options: { id: 'smoke-r1' } },
    { name: '统计', file: 'pages/stats/stats.js', options: {} },
    { name: '我的（设置）', file: 'pages/settings/settings.js', options: {} },
    { name: '周期费用', file: 'pages/period/period.js', options: {} },
];

let pass = 0;
let fail = 0;

PAGES.forEach(function (page) {
    const filePath = path.join(BASE, page.file);
    let error = null;
    try {
        delete require.cache[require.resolve(filePath)];
        captured = null;
        require(filePath);
        if (!captured) {
            throw new Error('页面没有调用 Page()');
        }
        const inst = makeInstance(captured, page.file);
        if (typeof inst.onLoad === 'function') {
            inst.onLoad(page.options || {});
        }
        if (typeof inst.onShow === 'function') {
            inst.onShow();
        }
        if (typeof inst.onReady === 'function') {
            inst.onReady();
        }
        // 关键：渲染数据必须可序列化（含 undefined / 函数会被小程序丢掉或报错）
        JSON.stringify(inst.data);
        page.instance = inst;
    } catch (err) {
        error = err;
    }
    if (error) {
        fail += 1;
        console.log('  ✗ ' + page.name + '：' + error.message);
        if (error.stack) {
            console.log('    ' + String(error.stack).split('\n')[1].trim());
        }
    } else {
        pass += 1;
    }
});

// 再点一遍报表页的「打包预览」，那里有区间相交判断
const reportsPage = PAGES[3].instance;
if (reportsPage) {
    try {
        if (typeof reportsPage.onShow === 'function') {
            reportsPage.onShow();
        }
        JSON.stringify(reportsPage.data);
    } catch (err) {
        fail += 1;
        console.log('  ✗ 报销页 onShow 二次触发：' + err.message);
    }
}

/* ============ 交互：删除必须真的删得掉（不靠 wx.showModal） ============ */
console.log('== 交互：删除链路 ==');

function step(name, fn) {
    try {
        fn();
        pass += 1;
    } catch (err) {
        fail += 1;
        console.log('  ✗ ' + name + '：' + err.message);
    }
}

function assert(name, condition) {
    if (condition) {
        pass += 1;
    } else {
        fail += 1;
        console.log('  ✗ ' + name);
    }
}

// 1) 报销单撤销
step('报销单：点撤销 → 弹确认 → 确认', function () {
    const page = PAGES[4].instance;
    page.handleRemove();
    if (!page.data.confirmShow) {
        throw new Error('点了撤销，确认层没出现');
    }
    page.doRemove();
});
assert('报销单撤销后真的没了', store.reportStore.getById('smoke-r1').error !== null);
assert('确认层已关闭', PAGES[4].instance.data.confirmShow === false);

// 2) 流水删除（编辑住宿那条）
step('流水：点删除 → 弹确认 → 确认', function () {
    const page = PAGES[2].instance;
    page.handleDelete();
    if (!page.data.confirmShow) {
        throw new Error('点了删除，确认层没出现');
    }
    page.doDelete();
});
assert('流水删除后真的没了', store.legStore.getById('smoke-l2').error !== null);
assert('删除后剩余 3 笔', store.legStore.list().data.length === 3);

// 3) 取消不能误删
step('流水：点删除 → 取消', function () {
    const page = PAGES[2].instance;
    page.handleDelete();
    page.cancelDelete();
});
assert('取消后那条还在', store.legStore.getById('smoke-l1').error === null);
assert('取消后确认层关闭', PAGES[2].instance.data.confirmShow === false);

// 4) 补贴：只有一个标准，改完要落到存储
step('补贴：改成 120 元 / 天', function () {
    const page = PAGES[6].instance;
    page.onShow();
    if (!page.data.subsidyPerDay) {
        throw new Error('补贴金额没读出来');
    }
    page.handleSubsidyInput({ detail: { value: '120' } });
    page.handleSubsidyBlur({ detail: { value: '120' } });
});
assert('补贴标准已保存（120 元）', store.getSettings().subsidyPerDayCents === 12000);
assert('输入框回填 120', PAGES[6].instance.data.subsidyPerDay === '120');

step('补贴：乱填金额要挡住', function () {
    const page = PAGES[6].instance;
    page.handleSubsidyBlur({ detail: { value: 'abc' } });
    if (store.getSettings().subsidyPerDayCents !== 12000) {
        throw new Error('非法输入把标准写坏了');
    }
    if (!page.data.tipText) {
        throw new Error('没给出提示');
    }
    if (page.data.subsidyPerDay !== '120') {
        throw new Error('没恢复成原值：' + page.data.subsidyPerDay);
    }
});

/* ============ 交互：周期费用（房租 / 水电物业） ============ */
console.log('== 交互：周期费用 ==');

step('周期费用：新建「电费」并保存', function () {
    const page = PAGES[7].instance;
    page.onShow();
    page.handleNew({ currentTarget: { dataset: { mode: 'recurring' } } });
    if (page.data.openId !== '__new__') {
        throw new Error('点了添加，草稿没打开');
    }
    page.handleField({ currentTarget: { dataset: { field: 'name' } }, detail: { value: '电费' } });
    page.handleField({ currentTarget: { dataset: { field: 'amount' } }, detail: { value: '120' } });
    page.handleCycle({ currentTarget: { dataset: { key: 'month' } } });
    page.dpOpen({ currentTarget: { dataset: { field: 'startDate', value: '2026-12-01' } } });
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-01' } } });
    page.handleSave();
    if (page.data.openId) {
        throw new Error('保存后没收起：' + page.data.tipText);
    }
});

const bill1 = store.billStore.list().data[0];
assert('账单存进去了', !!bill1 && bill1.name === '电费');
assert('金额存成分（120 元 = 12000 分）', !!bill1 && bill1.amountCents === 12000);
assert('周期存成每月', !!bill1 && bill1.cycle === 'month' && bill1.every === 1);

step('周期费用：名字为空要挡住', function () {
    const page = PAGES[7].instance;
    page.handleNew({ currentTarget: { dataset: { mode: 'recurring' } } });
    page.handleSave();
    if (store.billStore.list().data.length !== 1) {
        throw new Error('空名字也存进去了');
    }
    if (!page.data.tipText) {
        throw new Error('没给出提示');
    }
});

step('周期费用：房租一次付清，按天摊开', function () {
    const page = PAGES[7].instance;
    page.handleNew({ currentTarget: { dataset: { mode: 'upfront' } } });
    page.handleField({ currentTarget: { dataset: { field: 'name' } }, detail: { value: '房租' } });
    page.handleField({ currentTarget: { dataset: { field: 'amount' } }, detail: { value: '12000' } });
    page.dpOpen({ currentTarget: { dataset: { field: 'startDate', value: '2026-12-01' } } });
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-01' } } });
    page.dpOpen({ currentTarget: { dataset: { field: 'endDate', value: '2027-11-30' } } });
    page.dpPick({ currentTarget: { dataset: { date: '2027-11-30' } } });
    page.handleSave();
    if (page.data.openId) {
        throw new Error('房租没保存成功：' + page.data.tipText);
    }
});

const rentBill = store.billStore.list().data.filter(function (item) {
    return item.mode === 'upfront';
})[0];
assert('房租存进去了', !!rentBill);
assert('房租算出 365 天', !!rentBill && recurring.upfrontInfo(rentBill).days === 365);
assert('房租日均 32.88', !!rentBill && recurring.upfrontInfo(rentBill).dailyText === '32.88');

step('从账单点「记一笔」：预填并回写已交日期', function () {
    const filePath = path.join(BASE, 'pages/entry/entry.js');
    delete require.cache[require.resolve(filePath)];
    captured = null;
    require(filePath);
    const inst = makeInstance(captured, 'pages/entry/entry.js');
    inst.onLoad({
        category: 'housing',
        note: encodeURIComponent('电费'),
        amount: '120',
        bill: bill1.id,
    });
    if (inst.data.note !== '电费') {
        throw new Error('备注没带过来：' + inst.data.note);
    }
    if (inst.data.amount !== '120') {
        throw new Error('金额没带过来：' + inst.data.amount);
    }
    inst.handleSave();
    if (inst.data.saving !== true) {
        throw new Error('没保存成功');
    }
});
assert('流水记成住房类、金额对得上', store.legStore.list().data.some(function (leg) {
    return leg.category === 'housing' && leg.amountCents === 12000 && leg.note === '电费';
}));
assert('账单回写了已交日期', store.billStore.getById(bill1.id).data.lastPaidDate === today);

step('周期费用：删除账单', function () {
    const page = PAGES[7].instance;
    page.onShow();
    page.handleOpen({ currentTarget: { dataset: { id: rentBill.id } } });
    if (page.data.openId !== rentBill.id) {
        throw new Error('点了没展开');
    }
    page.handleAskRemove();
    if (!page.data.confirmShow) {
        throw new Error('点删除，确认层没出现');
    }
    page.doRemove();
    if (store.billStore.getById(rentBill.id).error === null) {
        throw new Error('没删掉');
    }
    if (page.data.openId) {
        throw new Error('删完还开着');
    }
});

/* ============ 交互：驻场补贴自动补记 ============ */
console.log('== 交互：驻场补贴 ==');

step('首页把昨天缺的补贴补上，且不重复补', function () {
    store.saveSettings({
        subsidyPerDayCents: 8000,
        autoSubsidy: { on: true, place: '渭南', startDate: dateUtil.addDays(today, -1) },
    });
    const page = PAGES[0].instance;
    const before = store.legStore.list().data.length;
    page.load();
    if (store.legStore.list().data.length !== before + 1) {
        throw new Error('昨天那笔没补上');
    }
    if (!page.data.autoInfo.on) {
        throw new Error('首页没显示自动补贴状态');
    }
    page.load();
    if (store.legStore.list().data.length !== before + 1) {
        throw new Error('刷新一次又补了一遍');
    }
});

step('删掉自动补贴的那笔，刷新不会再长回来', function () {
    const target = store.legStore.list().data.filter(function (leg) {
        return leg.auto && leg.category === 'subsidy';
    })[0];
    if (!target) {
        throw new Error('没有自动补的补贴可用');
    }
    const filePath = path.join(BASE, 'pages/entry/entry.js');
    delete require.cache[require.resolve(filePath)];
    captured = null;
    require(filePath);
    const inst = makeInstance(captured, 'pages/entry/entry.js');
    inst.onLoad({ id: target.id });
    inst.handleDelete();
    inst.doDelete();
    if (store.legStore.getById(target.id).error === null) {
        throw new Error('没删掉');
    }
    const skip = store.getSettings().autoSubsidy.skipDates || [];
    if (skip.indexOf(target.date) < 0) {
        throw new Error('没记下「这天别再补」');
    }
    PAGES[0].instance.load();
    const back = store.legStore.list().data.some(function (leg) {
        return leg.id === target.id;
    });
    if (back) {
        throw new Error('又补回来了');
    }
});

/* ============ 交互：页内选择器（替代原生 picker） ============ */
console.log('== 交互：选择器 ==');

const pickerUtil = require(path.join(BASE, 'utils', 'picker.js'));

step('日历格子结构正确（周一开头、6 行 42 格）', function () {
    const cal = pickerUtil.buildCalendar('2026-12-06');
    if (cal.cells.length !== 42) {
        throw new Error('格子数不是 42：' + cal.cells.length);
    }
    // 2026-12-01 是周二，周一开头时第 2 格（index 1）应该是 12-01
    if (cal.cells[1].date !== '2026-12-01') {
        throw new Error('12 月 1 日落位不对：' + cal.cells[1].date);
    }
    if (cal.cells[1].day !== 1 || cal.cells[1].inMonth !== true) {
        throw new Error('12/01 的格子标记不对');
    }
    const on = cal.cells.filter(function (cell) {
        return cell.isOn;
    });
    if (on.length !== 1 || on[0].date !== '2026-12-06') {
        throw new Error('选中态没标在 12/06');
    }
});

step('记账页：点日期行 → 打开面板 → 点某天 → 值写回', function () {
    const filePath = path.join(BASE, 'pages/entry/entry.js');
    delete require.cache[require.resolve(filePath)];
    captured = null;
    require(filePath);
    const page = makeInstance(captured, 'pages/entry/entry.js');
    page.onLoad({});

    page.dpOpen({ currentTarget: { dataset: { field: 'date', value: '2026-12-06' } } });
    if (!page.data.dp.show) {
        throw new Error('点了日期行，面板没打开');
    }
    page.dpShift({ currentTarget: { dataset: { delta: '-1' } } });
    if (page.data.dp.monthKey !== '2026-11') {
        throw new Error('上个月没切过去：' + page.data.dp.monthKey);
    }
    page.dpShift({ currentTarget: { dataset: { delta: '1' } } });
    if (page.data.dp.monthKey !== '2026-12') {
        throw new Error('切回 12 月失败：' + page.data.dp.monthKey);
    }
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-03' } } });
    if (page.data.dp.show) {
        throw new Error('选完面板没收起');
    }
    if (page.data.date !== '2026-12-03') {
        throw new Error('日期没写回：' + page.data.date);
    }
    if (page.data.weekdayText !== '周四') {
        throw new Error('星期没跟着更新：' + page.data.weekdayText);
    }
});

step('记账页：点「今天」直接选中今天', function () {
    const dateUtil = require(path.join(BASE, 'utils', 'date.js'));
    const filePath = path.join(BASE, 'pages/entry/entry.js');
    delete require.cache[require.resolve(filePath)];
    captured = null;
    require(filePath);
    const page = makeInstance(captured, 'pages/entry/entry.js');
    page.onLoad({});
    page.dpOpen({ currentTarget: { dataset: { field: 'date', value: '2026-01-01' } } });
    page.dpPickToday();
    if (page.data.date !== dateUtil.today()) {
        throw new Error('没选到今天：' + page.data.date);
    }
    if (page.data.dp.show) {
        throw new Error('选完面板没收起');
    }
});

step('记账页：住宿选完入住日，离店日跟着重算', function () {
    const filePath = path.join(BASE, 'pages/entry/entry.js');
    delete require.cache[require.resolve(filePath)];
    captured = null;
    require(filePath);
    const page = makeInstance(captured, 'pages/entry/entry.js');
    page.onLoad({ category: 'hotel' });
    page.handleInput({ currentTarget: { dataset: { field: 'nights' } }, detail: { value: '2' } });
    page.handleInput({ currentTarget: { dataset: { field: 'unitPrice' } }, detail: { value: '168' } });
    page.dpOpen({ currentTarget: { dataset: { field: 'date', value: '2026-12-04' } } });
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-04' } } });
    if (page.data.endDate !== '2026-12-06') {
        throw new Error('离店日没重算：' + page.data.endDate);
    }
});

step('周期费用页：两个日期各自独立写回', function () {
    const page = PAGES[7].instance;
    page.onShow();
    page.handleNew({ currentTarget: { dataset: { mode: 'recurring' } } });
    page.dpOpen({ currentTarget: { dataset: { field: 'startDate', value: '2026-12-01' } } });
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-05' } } });
    if (page.data.draft.startDate !== '2026-12-05') {
        throw new Error('开始日没写进草稿：' + page.data.draft.startDate);
    }
    page.dpOpen({ currentTarget: { dataset: { field: 'endDate', value: '2026-12-05' } } });
    page.dpPick({ currentTarget: { dataset: { date: '2027-01-05' } } });
    if (page.data.draft.endDate !== '2027-01-05') {
        throw new Error('结束日没写进草稿：' + page.data.draft.endDate);
    }
    if (page.data.draft.startDate !== '2026-12-05') {
        throw new Error('选结束日把开始日改了');
    }
    page.handleOpen({ currentTarget: { dataset: { id: '__new__' } } });
});

step('报销页：框选区间两个日期都能选', function () {
    const page = PAGES[3].instance;
    if (typeof page.onShow === 'function') {
        page.onShow();
    }
    page.handleOpenComposer();
    page.dpOpen({ currentTarget: { dataset: { field: 'from', value: page.data.from } } });
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-01' } } });
    page.dpOpen({ currentTarget: { dataset: { field: 'to', value: page.data.to } } });
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-05' } } });
    if (page.data.from !== '2026-12-01' || page.data.to !== '2026-12-05') {
        throw new Error('区间没写回：' + page.data.from + ' ~ ' + page.data.to);
    }
    if (page.data.fromDisplay !== '2026-12-01') {
        throw new Error('显示值没同步');
    }
    if (typeof page.data.preview.count !== 'number') {
        throw new Error('选完区间没重算预览');
    }
});

step('我的：提醒时间用页内时间选择器', function () {
    const page = PAGES[6].instance;
    page.onShow();
    page.tpOpen({ currentTarget: { dataset: { field: 'time', value: page.data.reminderTime } } });
    if (!page.data.tp.show) {
        throw new Error('时间面板没打开');
    }
    page.tpHour({ currentTarget: { dataset: { value: '21' } } });
    page.tpMinute({ currentTarget: { dataset: { value: '30' } } });
    page.tpConfirm();
    if (page.data.tp.show) {
        throw new Error('确认后面板没收起');
    }
    if (page.data.reminderTime !== '21:30') {
        throw new Error('时间没保存：' + page.data.reminderTime);
    }
    if (store.getSettings().reminder.time !== '21:30') {
        throw new Error('时间没落库');
    }
});

step('我的：自动补贴的开始日是日期选择器，不会串到提醒时间', function () {
    const page = PAGES[6].instance;
    page.onShow();
    page.dpOpen({ currentTarget: { dataset: { field: 'startDate', extra: 'auto', value: '2026-12-01' } } });
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-02' } } });
    if (store.getSettings().autoSubsidy.startDate !== '2026-12-02') {
        throw new Error('自动补贴开始日没写对：' + JSON.stringify(store.getSettings().autoSubsidy));
    }
    if (store.getSettings().reminder.time !== '21:30') {
        throw new Error('把提醒时间带坏了');
    }
});

step('统计页：点年份弹列表，选完重算', function () {
    const page = PAGES[5].instance;
    page.onShow();
    const target = page.data.years[page.data.years.length - 1];
    page.openYearPicker();
    if (!page.data.lp.show) {
        throw new Error('年份列表没打开');
    }
    page.lpPick({ currentTarget: { dataset: { value: String(target) } } });
    if (page.data.lp.show) {
        throw new Error('选完没收起');
    }
    if (String(page.data.year) !== String(target)) {
        throw new Error('年份没切过去：' + page.data.year);
    }
});

step('取消选择不写值', function () {
    const filePath = path.join(BASE, 'pages/entry/entry.js');
    delete require.cache[require.resolve(filePath)];
    captured = null;
    require(filePath);
    const page = makeInstance(captured, 'pages/entry/entry.js');
    page.onLoad({});
    const before = page.data.date;
    page.dpOpen({ currentTarget: { dataset: { field: 'date', value: before } } });
    page.dpClose();
    if (page.data.dp.show) {
        throw new Error('取消后面板还在');
    }
    if (page.data.date !== before) {
        throw new Error('取消却把日期改了');
    }
});

step('我的：点开关能切换并落库（不用原生 switch）', function () {
    const page = PAGES[6].instance;
    page.onShow();
    const before = store.getSettings().reminder.on;
    page.handleReminderToggle();
    const afterOn = store.getSettings().reminder.on;
    if (afterOn === before) {
        throw new Error('点开关没切换');
    }
    if (page.data.tipText.indexOf('记账提醒') < 0) {
        throw new Error('没给出开关反馈：' + page.data.tipText);
    }
    page.handleReminderToggle();
    if (store.getSettings().reminder.on !== before) {
        throw new Error('再点一次没回到原状态');
    }

    const beforeAuto = store.getSettings().autoSubsidy.on;
    page.onShow();
    page.handleAutoToggle();
    if (store.getSettings().autoSubsidy.on === beforeAuto) {
        throw new Error('自动补贴开关没切换');
    }
    page.handleAutoToggle();
});

step('我的：提醒的日期用第二个面板，不串到自动补贴', function () {
    const page = PAGES[6].instance;
    page.onShow();
    const beforeAuto = store.getSettings().autoSubsidy.startDate;
    page.dpOpen({ currentTarget: { dataset: { field: 'startDate', extra: 'reminder', target: 'dp2', value: '2026-12-01' } } });
    if (!page.data.dp2.show) {
        throw new Error('第二个日期面板没打开');
    }
    if (page.data.dp.show) {
        throw new Error('打开的是自动补贴那个面板');
    }
    page.dpPick({ currentTarget: { dataset: { date: '2026-12-03' } } });
    if (store.getSettings().reminder.startDate !== '2026-12-03') {
        throw new Error('提醒开始日没写对：' + store.getSettings().reminder.startDate);
    }
    if (store.getSettings().autoSubsidy.startDate !== beforeAuto) {
        throw new Error('把自动补贴的开始日带坏了');
    }
});

step('两个面板不会同时展开', function () {
    const page = PAGES[6].instance;
    page.onShow();
    page.dpOpen({ currentTarget: { dataset: { field: 'startDate', extra: 'auto', value: '2026-12-01' } } });
    if (!page.data.dp.show) {
        throw new Error('先开的没打开');
    }
    page.dpOpen({ currentTarget: { dataset: { field: 'startDate', extra: 'reminder', target: 'dp2', value: '2026-12-01' } } });
    if (page.data.dp.show) {
        throw new Error('前一个没自动收起');
    }
    if (!page.data.dp2.show) {
        throw new Error('后一个没打开');
    }
    page.dpClose();
    if (page.data.dp2.show) {
        throw new Error('关错了面板');
    }
});

/* ============ 报销单：分项小计 + A4 分页（真跑绘制） ============ */
console.log('== 报销单：分项小计与分页 ==');

const bulkIds = [];
for (let i = 0; i < 25; i += 1) {
    const id = 'bulk-' + i;
    bulkIds.push(id);
    store.legStore.create({
        id: id,
        date: dateUtil.addDays(today, -30 + i),
        category: i % 3 === 0 ? 'hotel' : (i % 3 === 1 ? 'train' : 'taxi'),
        amountCents: 1000 + i * 100,
        toPlace: '渭南',
        createdAt: 9000 + i,
        photoCount: 1,
    });
}
store.reportStore.create({
    id: 'smoke-r2',
    from: dateUtil.addDays(today, -30),
    to: today,
    title: '长单',
    legIds: bulkIds,
    totalCents: 55000,
    status: 'draft',
    createdAt: Date.now(),
});

function loadReportPage(id) {
    const filePath = path.join(BASE, 'pages', 'report', 'report.js');
    delete require.cache[require.resolve(filePath)];
    captured = null;
    require(filePath);
    const inst = makeInstance(captured, 'pages/report/report.js');
    inst.onLoad({ id: id });
    inst.render();
    return inst;
}

const longPage = loadReportPage('smoke-r2');
assert('25 笔切成 2 页', longPage.data.pageTotal === 2);
assert('分项小计固定 5 项', longPage.doc.subjects.length === 5);

const subjCents = {};
longPage.doc.subjects.forEach(function (item) {
    subjCents[item.key] = item.cents;
});
assert('住宿费只统住宿（不含火车）', subjCents.hotel === 19800);
assert('城市间交通费只统火车', subjCents.transport === 17200);
assert('市内交通费只统打车', subjCents.city === 18000);
assert('五项小计加起来等于单据总额', Object.keys(subjCents).reduce(function (a, k) { return a + subjCents[k]; }, 0) === 55000);

assert('第一页画了标题', ctxTexts.indexOf('差 旅 费 报 销 单') >= 0);
assert('第一页标了页码和总页数', ctxTexts.indexOf('第 1 页 / 共 2 页') >= 0);
assert('第一页提示接下页', ctxTexts.indexOf('（接下页）') >= 0);
assert('第一页不抢合计（合计只在末页）', ctxTexts.indexOf('分项小计') < 0 && ctxTexts.indexOf('合计（大写）') < 0);
assert('第一页有报销人（散页也认得出）', ctxTexts.indexOf('报销人') >= 0);

step('翻到第二页会重绘成末页', function () {
    longPage.handleNextPage();
    if (longPage.data.pageIndex !== 1) {
        throw new Error('页码没前进');
    }
});
assert('第二页标了「第 2 页 / 共 2 页」', ctxTexts.indexOf('第 2 页 / 共 2 页') >= 0);
assert('末页画了分项小计', ctxTexts.indexOf('分项小计') >= 0);
assert('末页画了合计大写', ctxTexts.indexOf('合计（大写）') >= 0);
assert('末页列出了伙食补助费', ctxTexts.indexOf('伙食补助费') >= 0);
assert('末页有三个签字位', ctxTexts.indexOf('报销人签字：') >= 0 && ctxTexts.indexOf('财务审批：') >= 0);
assert('末页不再写「接下页」', ctxTexts.indexOf('（接下页）') < 0);
assert('续页写了「续上页」', ctxTexts.indexOf('（续上页）') >= 0);

step('末页再点下一页不动', function () {
    longPage.handleNextPage();
    if (longPage.data.pageIndex !== 1) {
        throw new Error('末页还能往后翻');
    }
});
step('翻回第一页', function () {
    longPage.handlePrevPage();
    if (longPage.data.pageIndex !== 0) {
        throw new Error('回不去第一页');
    }
});
assert('翻回后画的是第一页', ctxTexts.indexOf('第 1 页 / 共 2 页') >= 0);

console.log(fail === 0
    ? '页面生命周期 + 删除交互：' + pass + ' 项通过，0 错误'
    : '页面生命周期 + 删除交互：通过 ' + pass + '，失败 ' + fail);
process.exit(fail ? 1 : 0);