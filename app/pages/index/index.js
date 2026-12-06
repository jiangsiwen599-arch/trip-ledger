const ledger = require('../../utils/ledger');
const expenseUtil = require('../../utils/expense');
const store = require('../../utils/store');
const money = require('../../utils/money');
const dateUtil = require('../../utils/date');
const recurring = require('../../utils/recurring');
const filterUtil = require('../../utils/filter');

function pad(value) {
    return value < 10 ? '0' + value : String(value);
}

/** 类别 key → 中文名，筛选提示里用 */
function categoryLabel(key) {
    for (let i = 0; i < store.CATEGORIES.length; i += 1) {
        if (store.CATEGORIES[i].key === key) {
            return store.CATEGORIES[i].name;
        }
    }
    return '其他';
}

/**
 * 筛选条件写在模块里，页面重建（Web 端切 tab 会销毁页面）后还能回到原样。
 * 小程序端页面常驻，用不到，但也不冲突。
 */
let lastFilter = { month: 'all', category: 'all' };

/** 当前钟点 HH:mm，用来判断今天是否已经过了提醒时间 */
function clockNow() {
    const now = new Date();
    return pad(now.getHours()) + ':' + pad(now.getMinutes());
}

Page({
    data: {
        viewState: 'loading',
        docNo: '',
        ownerText: '',
        place: null,
        streak: { active: false, days: 0, totalText: '0.00', legCount: 0, gapToToday: 0 },
        routes: [],
        groups: [],
        totals: { totalCents: 0, totalText: '0.00', upperText: '零元整', count: 0, photoCount: 0, breakdown: [] },
        pending: { totalText: '0.00', count: 0 },
        hasData: false,
        errorText: '',
        reminder: { show: false, sub: '', billText: '', todayCount: 0 },
        autoInfo: { on: false, text: '' },

        // 筛选：月份 + 类型（支付宝账单那种：一条筛选栏 + 底部弹层）
        filter: { month: lastFilter.month, category: lastFilter.category },
        filterActive: false,
        filterText: '',
        monthText: '全部账单',
        typeActive: false,
        typeText: '全部类型',
        monthPanel: { show: false, year: 0, title: '', cells: [] },
        typePanel: { show: false, draft: 'all', cells: [] },
        todaySum: { totalText: '0.00', count: 0 },
    },

    onShow() {
        // 页面被重建时把筛选补回来（Web 端切 tab 会重建）
        if (this.data.filter.month !== lastFilter.month || this.data.filter.category !== lastFilter.category) {
            this.setData({ filter: { month: lastFilter.month, category: lastFilter.category } });
        }
        this.load();
    },

    onPullDownRefresh() {
        this.load();
        wx.stopPullDownRefresh();
    },

    load() {
        const todayStr = dateUtil.today();

        // 先把今天该补的驻场补贴补上，再读数据，否则本程累计和待报销会少这一笔
        recurring.syncAutoSubsidy(store, todayStr);

        const legsResult = store.legStore.list();
        if (legsResult.error) {
            this.setData({ viewState: 'error', errorText: '读取本机数据失败，请重试。' });
            return;
        }
        const reportsResult = store.reportStore.list();
        const bills = store.billStore.list().data;
        const settings = store.getSettings();
        const legs = legsResult.data;
        const reports = reportsResult.data;
        // 只看选中范围的记录；「全部」时就是原样
        const filter = this.data.filter;
        const shown = filterUtil.apply(legs, filter);
        const pending = ledger.pendingLegs(shown, reports);
        const pendingSum = expenseUtil.summarize(pending);
        const streak = ledger.tripStreak(legs, settings.homeBase);
        const place = ledger.currentPlace(legs);
        const now = new Date();
        const ownerParts = [];
        if (settings.ownerName) {
            ownerParts.push(settings.ownerName);
        }
        if (settings.department) {
            ownerParts.push(settings.department);
        }

        const todayLegs = legs.filter(function (leg) {
            return leg.date === todayStr;
        });
        const todaySum = expenseUtil.summarize(todayLegs);

        // 月份面板与类型面板的数据：只在打开时算，别每次 load 都跑
        const isFiltered = filterUtil.active(filter);
        const filterText = isFiltered
            ? filterUtil.monthLabel(filter.month) + (filter.category !== 'all' ? ' · ' + categoryLabel(filter.category) : '')
            : '';
        const monthText = filter.month === 'all' ? '全部账单' : filterUtil.monthLabel(filter.month);
        const typeActive = filter.category !== 'all';

        // 提醒的是「记账」，不是催缴费；账上已经记了就不打扰
        const reminderCfg = recurring.reminderConfig(settings.reminder);
        const hit = recurring.reminderHit(reminderCfg, todayStr);
        const overdueTime = clockNow() >= reminderCfg.time;
        const dueNames = bills.filter(function (bill) {
            const status = recurring.billStatus(bill, todayStr);
            return status.key === 'due' || status.key === 'overdue';
        }).map(function (bill) {
            return bill.name;
        }).slice(0, 3);

        const reminder = {
            show: hit && todayLegs.length === 0,
            sub: recurring.cycleText(reminderCfg.cycle, reminderCfg.every) + ' ' + reminderCfg.time
                + (overdueTime ? ' · 已经过点，现在补上' : ' 提醒你'),
            billText: dueNames.length ? dueNames.join('、') + ' 这期也该记了' : '',
            todayCount: todayLegs.length,
        };

        // 自动补贴的状态：记到哪天、共几天，让用户知道它真的在跑
        const autoCfg = settings.autoSubsidy;
        let autoInfo = { on: false, text: '' };
        if (autoCfg.on && autoCfg.place) {
            let lastDate = '';
            let count = 0;
            legs.forEach(function (leg) {
                if (!leg.auto || leg.category !== 'subsidy') {
                    return;
                }
                count += 1;
                if (leg.date > lastDate) {
                    lastDate = leg.date;
                }
            });
            autoInfo = {
                on: true,
                text: '驻场补贴 ¥' + money.format(settings.subsidyPerDayCents) + ' / 天 · ' + autoCfg.place
                    + (count ? ' · 已自动记 ' + count + ' 天（到 ' + dateUtil.dayLabel(lastDate) + '）' : ''),
            };
        }

        this.setData({
            viewState: legs.length ? 'ready' : 'empty',
            docNo: now.getFullYear() + ' 年 ' + (now.getMonth() + 1) + ' 月',
            ownerText: ownerParts.length ? ownerParts.join(' · ') : '未填写报销人，去「我的」完善',
            place: place,
            streak: streak,
            routes: ledger.recentRoutes(legs, 5),
            groups: expenseUtil.groupByDate(shown),
            totals: expenseUtil.summarize(shown),
            todaySum: { totalText: todaySum.totalText, count: todaySum.count },
            monthText: monthText,
            typeActive: typeActive,
            typeText: typeActive ? categoryLabel(filter.category) : '全部类型',
            filterActive: isFiltered,
            filterText: filterText,
            pending: {
                totalText: pendingSum.totalText,
                count: pendingSum.count,
            },
            hasData: legs.length > 0,
            reminder: reminder,
            autoInfo: autoInfo,
        });
    },

    /* ---------------- 月份选择（支付宝账单那种底部弹层） ---------------- */

    /** 有数据的月份集合，用来把空月份置灰 */
    monthLookup() {
        const legs = store.legStore.list().data;
        const map = {};
        legs.forEach(function (leg) {
            const key = filterUtil.monthKey(leg.date);
            if (key) {
                map[key] = (map[key] || 0) + 1;
            }
        });
        return map;
    },

    /** 年 → 12 个格子 */
    monthCells(year, has) {
        const picked = this.data.filter.month;
        const cells = filterUtil.months.map(function (mm) {
            const key = year + '-' + mm;
            return {
                key: key,
                label: Number(mm) + ' 月',
                on: picked === key,
                count: has[key] || 0,
                empty: !has[key],
            };
        });
        return cells;
    },

    openMonthPanel() {
        const has = this.monthLookup();
        const years = Object.keys(has).map(function (key) {
            return Number(key.slice(0, 4));
        });
        const nowYear = new Date().getFullYear();
        let year = nowYear;
        if (this.data.filter.month !== 'all') {
            year = Number(this.data.filter.month.slice(0, 4));
        } else if (years.length) {
            // 「全部账单」状态打开时，默认停在最近有数据的那个月
            year = Math.max.apply(null, years.concat([nowYear]));
        }
        this.setData({
            monthPanel: {
                show: true,
                year: year,
                title: year + ' 年',
                cells: this.monthCells(year, has),
            },
        });
    },

    closeMonthPanel() {
        this.setData({ 'monthPanel.show': false });
    },

    shiftMonthYear(event) {
        const has = this.monthLookup();
        const delta = Number(event.currentTarget.dataset.delta) || 0;
        const year = this.data.monthPanel.year + delta;
        const years = Object.keys(has).map(function (key) {
            return Number(key.slice(0, 4));
        });
        const min = years.length ? Math.min.apply(null, years) : new Date().getFullYear();
        if (year < min || year > new Date().getFullYear()) {
            return;
        }
        this.setData({
            monthPanel: {
                show: true,
                year: year,
                title: year + ' 年',
                cells: this.monthCells(year, has),
            },
        });
    },

    pickMonth(event) {
        const key = event.currentTarget.dataset.key;
        if (!key) {
            return;
        }
        lastFilter = { month: key, category: this.data.filter.category };
        this.setData({
            'monthPanel.show': false,
            filter: { month: key, category: this.data.filter.category },
        });
        this.load();
    },

    pickAllMonths() {
        lastFilter = { month: 'all', category: this.data.filter.category };
        this.setData({
            'monthPanel.show': false,
            filter: { month: 'all', category: this.data.filter.category },
        });
        this.load();
    },

    /* ---------------- 类型筛选 ---------------- */

    openTypePanel() {
        const draft = this.data.filter.category;
        this.setData({
            typePanel: {
                show: true,
                draft: draft,
                cells: [{ key: 'all', label: '全部类型', on: draft === 'all' }].concat(
                    store.CATEGORIES.map(function (item) {
                        return { key: item.key, label: item.name, on: draft === item.key };
                    })
                ),
            },
        });
    },

    closeTypePanel() {
        this.setData({ 'typePanel.show': false });
    },

    pickTypeDraft(event) {
        const key = event.currentTarget.dataset.key;
        if (!key) {
            return;
        }
        this.setData({
            'typePanel.draft': key,
            'typePanel.cells': this.data.typePanel.cells.map(function (cell) {
                return { key: cell.key, label: cell.label, on: cell.key === key };
            }),
        });
    },

    applyTypePanel() {
        const key = this.data.typePanel.draft;
        lastFilter = { month: this.data.filter.month, category: key };
        this.setData({
            'typePanel.show': false,
            filter: { month: this.data.filter.month, category: key },
        });
        this.load();
    },

    /** 弹层里点「重置」：清掉所有筛选 */
    resetFilterPanel() {
        lastFilter = { month: 'all', category: 'all' };
        this.setData({
            'monthPanel.show': false,
            'typePanel.show': false,
            filter: { month: 'all', category: 'all' },
        });
        this.load();
    },

    /** 不再需要「点一下看全部」的入口，保留给空态用 */
    handleFilterReset() {
        this.resetFilterPanel();
    },

    handleAdd() {
        wx.navigateTo({ url: '/pages/entry/entry' });
    },

    handleQuick(event) {
        const category = event.currentTarget.dataset.category;
        wx.navigateTo({ url: '/pages/entry/entry?category=' + category });
    },

    handleEdit(event) {
        const id = event.currentTarget.dataset.id;
        if (!id) {
            return;
        }
        wx.navigateTo({ url: '/pages/entry/entry?id=' + id });
    },

    handleGoReports() {
        wx.switchTab({ url: '/pages/reports/reports' });
    },

    handleGoPeriod() {
        wx.navigateTo({ url: '/pages/period/period' });
    },

    handleRetry() {
        this.setData({ viewState: 'loading' });
        this.load();
    },
});
