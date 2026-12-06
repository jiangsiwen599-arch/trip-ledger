const store = require('../../utils/store');
const picker = require('../../utils/picker');
const ledger = require('../../utils/ledger');
const expenseUtil = require('../../utils/expense');
const dateUtil = require('../../utils/date');
const money = require('../../utils/money');

/** 模块级函数：放进 Page 里再在 map 回调里用 this 调，this 不是页面实例 */
function formatCreated(stamp) {
    if (!stamp) {
        return '';
    }
    const date = new Date(stamp);
    return (date.getMonth() + 1) + '/' + date.getDate() + ' 生成';
}

const PAGE = {
    data: {
        dp: picker.emptyState(),
        viewState: 'loading',
        pending: { totalText: '0.00', count: 0 },
        pendingDays: 0,
        reports: [],
        showComposer: false,
        from: '',
        to: '',
        fromDisplay: '',
        toDisplay: '',
        preview: { count: 0, totalText: '0.00', upperText: '零元整', ready: false },
    },

    onShow() {
        this.load();
    },

    onPullDownRefresh() {
        this.load();
        wx.stopPullDownRefresh();
    },

    load() {
        const legs = store.legStore.list().data;
        const reportList = store.reportStore.list().data;
        const pending = ledger.pendingLegs(legs, reportList);
        const pendingSum = expenseUtil.summarize(pending);
        const days = {};
        pending.forEach(function (leg) {
            if (leg.date) {
                days[leg.date] = true;
            }
        });

        const reports = reportList.slice().sort(function (a, b) {
            return (b.createdAt || 0) - (a.createdAt || 0);
        }).map(function (report) {
            const status = store.statusOf(report.status);
            return {
                id: report.id,
                title: report.title || '差旅费报销',
                rangeText: (report.from ? dateUtil.dayLabel(report.from) : '—') + ' 至 ' + (report.to ? dateUtil.dayLabel(report.to) : '—'),
                status: report.status,
                statusText: status.text,
                statusTone: status.tone,
                totalText: money.format(report.totalCents),
                countText: (report.legIds ? report.legIds.length : 0) + ' 笔',
                createdText: formatCreated(report.createdAt),
            };
        });

        this.setData({
            viewState: 'ready',
            pending: { totalText: pendingSum.totalText, count: pendingSum.count },
            pendingDays: Object.keys(days).length,
            reports: reports,
        });
    },

    handleOpenComposer() {
        const legs = store.legStore.list().data;
        const reportList = store.reportStore.list().data;
        const pending = ledger.pendingLegs(legs, reportList);
        if (!pending.length) {
            wx.showToast({ title: '没有待报销的记录了', icon: 'none' });
            return;
        }
        const dates = pending.map(function (leg) {
            return leg.date;
        }).filter(Boolean).sort();
        const from = dates[0] || dateUtil.today();
        const to = dates[dates.length - 1] || dateUtil.today();
        this.setData({
            showComposer: true,
            from: from,
            to: to,
            fromDisplay: from,
            toDisplay: to,
        });
        this.refreshPreview();
    },

    handleCloseComposer() {
        this.setData({ showComposer: false });
    },

    applyPicked(picked) {
        const field = picked.field;
        if (field !== 'from' && field !== 'to') {
            return;
        }
        const patch = {};
        patch[field] = picked.value;
        patch[field + 'Display'] = picked.value;
        this.setData(patch);
        this.refreshPreview();
    },

    refreshPreview() {
        const legs = store.legStore.list().data;
        const reportList = store.reportStore.list().data;
        const pending = ledger.pendingLegs(legs, reportList);
        const from = this.data.from;
        const to = this.data.to;
        const picked = ledger.pickRange(pending, from, to);
        const sum = expenseUtil.summarize(picked);
        // 住宿是「一张票管一段」，跨出所选区间的会整笔带进来，得说清楚
        let crossCount = 0;
        picked.forEach(function (leg) {
            const span = ledger.spanOf(leg);
            if (span && ((from && span.start < from) || (to && span.end > to))) {
                crossCount += 1;
            }
        });
        this.setData({
            preview: {
                count: sum.count,
                totalText: sum.totalText,
                upperText: sum.upperText,
                ready: sum.count > 0,
                crossText: crossCount > 0
                    ? '含 ' + crossCount + ' 笔日期跨出所选区间，按整笔金额计入'
                    : '',
            },
        });
    },

    handleCreate() {
        const data = this.data;
        const legs = store.legStore.list().data;
        const reportList = store.reportStore.list().data;
        const pending = ledger.pendingLegs(legs, reportList);
        const picked = ledger.pickRange(pending, data.from, data.to);
        if (!picked.length) {
            wx.showToast({ title: '这段时间没有可报的记录', icon: 'none' });
            return;
        }
        const sum = expenseUtil.summarize(picked);
        const report = {
            id: store.genId('r_'),
            from: data.from,
            to: data.to,
            title: dateUtil.dayLabel(data.from) + ' — ' + dateUtil.dayLabel(data.to) + ' 差旅费',
            legIds: picked.map(function (leg) {
                return leg.id;
            }),
            totalCents: sum.totalCents,
            status: 'draft',
            createdAt: Date.now(),
        };
        const result = store.reportStore.create(report);
        if (result.error) {
            wx.showToast({ title: '生成失败，请重试', icon: 'none' });
            return;
        }
        this.setData({ showComposer: false });
        wx.navigateTo({ url: '/pages/report/report?id=' + report.id });
    },

    handleOpenReport(event) {
        const id = event.currentTarget.dataset.id;
        if (!id) {
            return;
        }
        wx.navigateTo({ url: '/pages/report/report?id=' + id });
    },
    /* 页内选择器：字面定义，避免依赖运行时混入 */
    dpOpen(event) {
        return picker.datePickerMethods.dpOpen.call(this, event);
    },
    dpShift(event) {
        return picker.datePickerMethods.dpShift.call(this, event);
    },
    dpPick(event) {
        return picker.datePickerMethods.dpPick.call(this, event);
    },
    dpPickToday(event) {
        return picker.datePickerMethods.dpPickToday.call(this, event);
    },
    dpClose(event) {
        return picker.datePickerMethods.dpClose.call(this, event);
    },
    dpNoop(event) {
        return picker.datePickerMethods.dpNoop.call(this, event);
    },

};

Page(PAGE);
