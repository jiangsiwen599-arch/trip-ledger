const ledger = require('../../utils/ledger');
const expenseUtil = require('../../utils/expense');
const store = require('../../utils/store');
const money = require('../../utils/money');
const dateUtil = require('../../utils/date');
const recurring = require('../../utils/recurring');

function pad(value) {
    return value < 10 ? '0' + value : String(value);
}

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
    },

    onShow() {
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
        const pending = ledger.pendingLegs(legs, reports);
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
            groups: expenseUtil.groupByDate(legs),
            totals: expenseUtil.summarize(legs),
            pending: {
                totalText: pendingSum.totalText,
                count: pendingSum.count,
            },
            hasData: legs.length > 0,
            reminder: reminder,
            autoInfo: autoInfo,
        });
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
