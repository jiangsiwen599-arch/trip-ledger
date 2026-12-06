const store = require('../../utils/store');
const picker = require('../../utils/picker');
const money = require('../../utils/money');
const dateUtil = require('../../utils/date');
const recurring = require('../../utils/recurring');
const notify = require('../../utils/notify');
const geo = require('../../utils/geo');
const exporter = require('../../utils/exporter');
const exportFile = require('../../utils/export-file');

/** 系统通知权限状态 → 给人看的一句话 */
function notifyTextOf(state) {
    if (state === 'granted') {
        return '已开启，到点由系统弹';
    }
    if (state === 'denied') {
        return '被拒绝了，去系统设置里打开';
    }
    if (state === 'prompt') {
        return '还没授权';
    }
    if (state === 'unsupported') {
        return '当前版本不支持';
    }
    return '未知状态';
}

/** 跳过节假日的提示尾巴 */
function skippedText(list) {
    const days = (list || []).length;
    if (!days) {
        return '';
    }
    const names = {};
    (list || []).forEach(function (item) {
        names[item.name] = (names[item.name] || 0) + 1;
    });
    const detail = Object.keys(names)
        .map(function (name) {
            return name;
        })
        .join('、');
    return '，跳过 ' + days + ' 天法定节假日（' + detail + '）';
}

function autoSummary(auto, perDayCents) {
    if (!auto.on) {
        return '未开启';
    }
    const parts = ['每天 ¥' + money.format(perDayCents)];
    if (auto.place) {
        parts.push(auto.place);
    }
    if (auto.startDate) {
        parts.push(dateUtil.dayLabel(auto.startDate) + ' 起');
    }
    if (auto.endDate) {
        parts.push('到 ' + dateUtil.dayLabel(auto.endDate));
    }
    return parts.join(' · ');
}

const PAGE = {
    data: {
        dp: picker.emptyState(),
        dp2: picker.emptyState(),
        tp: picker.emptyTimeState(),
        ownerName: '',
        department: '',
        homeBase: '',
        subsidyPerDay: '',
        dataCount: 0,
        reportCount: 0,
        billCount: 0,
        tipText: '',
        confirmShow: false,
        confirmKind: '',
        confirmTitle: '',
        confirmText: '',
        confirmOkText: '删除',
        pendingImport: null,

        // 记账提醒
        reminderOn: false,
        reminderTime: '20:00',
        reminderCycle: 'day',
        reminderEvery: '1',
        reminderStart: '',
        reminderEnd: '',
        reminderText: '未开启',

        // 系统通知（iOS 本地通知）
        notifyStatus: 'unknown',
        notifyText: '未知状态',

        // 驻场自动补贴
        autoOn: false,
        autoPlace: '',
        autoStart: '',
        autoEnd: '',
        autoText: '未开启',
        autoSkipHolidays: true,
        resyncArmed: false,
        locating: false,
    },

    onShow() {
        this.load();
    },

    load() {
        const settings = store.getSettings();
        const reminder = settings.reminder;
        const auto = settings.autoSubsidy;
        this.setData({
            ownerName: settings.ownerName,
            department: settings.department,
            homeBase: settings.homeBase,
            subsidyPerDay: money.centsToInput(settings.subsidyPerDayCents),
            dataCount: store.legStore.list().data.length,
            reportCount: store.reportStore.list().data.length,
            billCount: store.billStore.list().data.length,
            reminderOn: reminder.on,
            reminderTime: reminder.time,
            reminderCycle: reminder.cycle,
            reminderEvery: String(reminder.every || 1),
            reminderStart: reminder.startDate,
            reminderEnd: reminder.endDate,
            reminderText: recurring.reminderSummary(reminder),
            autoOn: auto.on,
            autoPlace: auto.place,
            autoSkipHolidays: auto.skipHolidays !== false,
            autoStart: auto.startDate,
            autoEnd: auto.endDate,
            autoText: autoSummary(auto, settings.subsidyPerDayCents),
        });
        this.refreshNotify();
    },

    /** 读系统通知权限，把状态显示出来 */
    refreshNotify() {
        const self = this;
        if (!notify.supported()) {
            this.setData({
                notifyStatus: 'unsupported',
                notifyText: notifyTextOf('unsupported'),
            });
            return;
        }
        notify.permission().then(function (state) {
            self.setData({
                notifyStatus: state,
                notifyText: notifyTextOf(state),
            });
        });
    },

    /** 把当前提醒设置同步进系统通知中心 */
    applyNotify() {
        const self = this;
        if (!notify.supported()) {
            return;
        }
        const reminder = store.getSettings().reminder;
        notify.sync(reminder, { ask: !!reminder.on }).then(function (res) {
            const state = res.permission || self.data.notifyStatus;
            const patch = {
                notifyStatus: state,
                notifyText: notifyTextOf(state),
            };
            if (!res.ok && res.reason === 'denied') {
                patch.tipText = '系统通知被关掉了：去 设置 → 通知 → 差旅流水 打开';
            }
            self.setData(patch);
        });
    },

    saveReminder(patch) {
        store.saveSettings({ reminder: patch });
        this.load();
        this.applyNotify();
    },

    saveAuto(patch) {
        store.saveSettings({ autoSubsidy: patch });
        this.load();
    },

    handleReminderToggle() {
        const on = !this.data.reminderOn;
        this.saveReminder({ on: on });
        this.setData({ tipText: on ? '已开启记账提醒：到点由系统通知提醒你' : '已关闭记账提醒，系统通知也撤掉了' });
    },

    applyPicked(picked) {
        if (picked.extra === 'time') {
            this.saveReminder({ time: picked.value });
            return;
        }
        if (!picked.field || !picked.value) {
            return;
        }
        const patch = {};
        patch[picked.field] = picked.value;
        if (picked.extra === 'reminder') {
            this.saveReminder(patch);
        } else {
            this.saveAuto(patch);
        }
    },

    handleReminderCycle(event) {
        this.saveReminder({ cycle: event.currentTarget.dataset.key });
    },

    handleReminderEvery(event) {
        const every = Math.max(1, Math.min(60, Number(event.detail.value) || 1));
        this.saveReminder({ every: every });
    },

    handleReminderClear(event) {
        const field = event.currentTarget.dataset.field;
        const patch = {};
        patch[field] = '';
        this.saveReminder(patch);
    },

    handleAutoToggle() {
        const on = !this.data.autoOn;
        this.saveAuto({ on: on });
        if (!on) {
            this.setData({ tipText: '已关闭自动补贴' });
            return;
        }
        // 开了却没填地点：直接定位一次填上，省得用户不知道该填什么
        if (!this.data.autoPlace) {
            this.setData({ tipText: '已开启：正在定位当前城市…' });
            this.locatePlace(false);
            return;
        }
        this.setData({ tipText: '已开启：每天自动补一笔补贴' });
    },

    /** 用定位结果当驻场地点。force=true 表示不用缓存，重新定位 */
    locatePlace(force) {
        const self = this;
        this.setData({ locating: true });
        geo.locate({ force: !!force }).then(function (res) {
            self.setData({ locating: false });
            if (!res.ok || !res.city) {
                self.setData({ tipText: '定位没成功，手填一下驻场地点也行' });
                return;
            }
            self.saveAuto({ place: res.city });
            self.setData({
                tipText: '定位到了 ' + res.city + (res.source === 'stale' ? '（上次的定位，可能已经换城市）' : ''),
            });
        });
    },

    handleAutoLocate() {
        if (this.data.locating) {
            return;
        }
        this.locatePlace(true);
    },

    handleSkipHolidays() {
        const next = !this.data.autoSkipHolidays;
        this.saveAuto({ skipHolidays: next });
        this.setData({ tipText: next ? '法定节假日不自动补（元旦、春节、国庆这些）' : '法定节假日也照常补' });
    },

    /**
     * 重算补贴：先删掉所有「自动生成」的补贴，再按现在的规则补一遍。
     * 手动记的补贴、别的类别一律不碰。
     * 两下确认，第一下只提示 —— 删数据不弹系统框，避免误触。
     */
    handleResyncSubsidy() {
        if (!this.data.resyncArmed) {
            const self = this;
            this.setData({ resyncArmed: true, tipText: '再点一次就重算：自动生成的补贴会全删掉，再按现在的规则补' });
            setTimeout(function () {
                if (self.data && self.data.resyncArmed) {
                    self.setData({ resyncArmed: false, tipText: '' });
                }
            }, 5000);
            return;
        }

        const legs = store.legStore.list().data || [];
        const keep = legs.filter(function (leg) {
            return !(leg.category === 'subsidy' && leg.auto);
        });
        const dropped = legs.length - keep.length;
        store.legStore.replaceAll(keep);
        // 手动跳过的日期一并清掉，否则重算时还是按旧的跳过名单
        store.saveSettings({ autoSubsidy: { skipDates: [] } });

        const result = recurring.syncAutoSubsidy(store, dateUtil.today());
        this.setData({
            resyncArmed: false,
            tipText: '删掉 ' + dropped + ' 笔旧补贴，按现在规则补了 ' + result.added + ' 笔' +
                (result.plan.capped ? '（只往前补 92 天）' : '') +
                (result.plan.skippedHolidays.length ? '，跳过 ' + result.plan.skippedHolidays.length + ' 天法定节假日' : ''),
        });
        this.load();
    },

    handleAutoPlaceBlur(event) {        const place = (event.detail.value || '').trim();
        this.saveAuto({ place: place });
        if (!place) {
            this.setData({ tipText: '点「定位」或手填驻场地点，自动补贴要用它做城市' });
        }
    },

    handleAutoClear(event) {
        const field = event.currentTarget.dataset.field;
        const patch = {};
        patch[field] = '';
        this.saveAuto(patch);
    },

    /** 开了自动补贴但起始日填在过去时，把缺的一次补齐 */
    handleSyncSubsidy() {
        const result = recurring.syncAutoSubsidy(store, dateUtil.today());
        if (result.error) {
            this.setData({ tipText: '补记失败，检查一下补贴金额和地点' });
            return;
        }
        if (result.plan.reason === 'no-place') {
            this.setData({ tipText: '先填驻场地点' });
            return;
        }
        if (result.plan.reason === 'no-amount') {
            this.setData({ tipText: '先把每天的补贴金额填上' });
            return;
        }
        this.setData({
            tipText: result.added
                ? '补了 ' + result.added + ' 笔补贴' + (result.plan.capped ? '（只往前补 92 天）' : '')
                    + skippedText(result.plan.skippedHolidays)
                : '没有缺的，已经都记上了',
        });
        this.load();
    },

    handlePeriod() {
        wx.navigateTo({ url: '/pages/period/period' });
    },

    handleBlur(event) {
        const field = event.currentTarget.dataset.field;
        const value = (event.detail.value || '').trim();
        const patch = {};
        patch[field] = value;
        store.saveSettings(patch);
        this.setData(patch);
    },

    handleSubsidyInput(event) {
        this.setData({ subsidyPerDay: event.detail.value });
    },

    handleSubsidyBlur(event) {
        const cents = money.inputToCents(event.detail.value);
        if (cents <= 0) {
            this.setData({
                tipText: '补贴金额要大于 0，已恢复原值',
                subsidyPerDay: money.centsToInput(store.getSettings().subsidyPerDayCents),
            });
            return;
        }
        store.saveSettings({ subsidyPerDayCents: cents });
        this.setData({
            subsidyPerDay: money.centsToInput(cents),
            tipText: '补贴标准已改成 ¥' + money.format(cents) + ' / 天',
        });
    },

    handleStats() {
        wx.navigateTo({ url: '/pages/stats/stats' });
    },

    /** 导出明细 CSV：财务拿去算账用 */
    handleExportExcel() {
        this.exportCsv('明细', '正在生成明细表…', function (legs) {
            return exporter.buildCsv(legs);
        });
    },

    /** 导出科目汇总 CSV */
    handleExportSummary() {
        this.exportCsv('科目汇总', '正在生成汇总表…', function (legs) {
            return exporter.buildSummaryCsv(legs);
        });
    },

    exportCsv(prefix, busyText, build) {
        const self = this;
        const legs = store.legStore.list().data;
        if (!legs.length) {
            this.setData({ tipText: '还没有流水，先记一笔再导出' });
            return;
        }
        this.setData({ tipText: busyText });
        let text = '';
        try {
            text = build(legs);
        } catch (err) {
            this.setData({ tipText: '生成失败：' + String((err && err.message) || err) });
            return;
        }
        exportFile
            .saveText(exporter.fileName(prefix), text)
            .then(function (res) {
                self.setData({ tipText: res.message || (res.ok ? '已导出' : '导出失败') });
            })
            .catch(function (err) {
                self.setData({ tipText: '导出失败：' + String((err && err.message) || err) });
            });
    },

    handleExport() {
        const payload = store.exportAll();
        const text = JSON.stringify(payload);
        const self = this;
        wx.setClipboardData({
            data: text,
            success() {
                self.setData({
                    tipText: '备份已复制：' + payload.legs.length + ' 笔流水、' + payload.reports.length + ' 张单。票据照片不进备份。',
                });
            },
            fail() {
                self.setData({ tipText: '数据太大，复制失败' });
            },
        });
    },

    handleImport() {
        const self = this;
        wx.getClipboardData({
            success(res) {
                let payload = null;
                try {
                    payload = JSON.parse(res.data);
                } catch (err) {
                    self.setData({ tipText: '剪贴板里没有可用的备份' });
                    return;
                }
                if (!payload || payload.app !== 'trip-ledger') {
                    self.setData({ tipText: '剪贴板里的内容不像是备份数据' });
                    return;
                }
                self.setData({
                    confirmShow: true,
                    confirmKind: 'import',
                    confirmTitle: '导入备份？',
                    confirmText: '将用备份里的 ' + (payload.legs ? payload.legs.length : 0) + ' 笔流水覆盖现在的数据。',
                    confirmOkText: '覆盖导入',
                    pendingImport: payload,
                });
            },
            fail() {
                self.setData({ tipText: '读不到剪贴板' });
            },
        });
    },

    handleClear() {
        this.setData({
            confirmShow: true,
            confirmKind: 'clear',
            confirmTitle: '清空所有数据？',
            confirmText: '流水和报销单会全部删掉，无法恢复。建议先导出备份。',
            confirmOkText: '清空',
            pendingImport: null,
        });
    },

    cancelConfirm() {
        this.setData({ confirmShow: false, confirmKind: '', pendingImport: null });
    },

    doConfirm() {
        const kind = this.data.confirmKind;
        const payload = this.data.pendingImport;
        this.setData({ confirmShow: false, confirmKind: '', pendingImport: null });
        if (kind === 'clear') {
            store.clearAll();
            // 清空后自动补贴会立刻把历史天数重新补回来，
            // 看起来就像「没清掉」。所以把起点挪到今天，从今天重新记。
            const auto = store.getSettings().autoSubsidy;
            if (auto.on) {
                store.saveSettings({ autoSubsidy: { startDate: dateUtil.today(), skipDates: [] } });
            }
            this.setData({ tipText: auto.on ? '已清空，驻场补贴从今天重新开始' : '已清空' });
            this.load();
            return;
        }
        if (kind === 'import') {
            const result = store.importAll(payload);
            this.setData({ tipText: result.error ? '导入失败，数据格式不对' : '已导入备份' });
            this.load();
        }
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
    tpOpen(event) {
        return picker.datePickerMethods.tpOpen.call(this, event);
    },
    tpHour(event) {
        return picker.datePickerMethods.tpHour.call(this, event);
    },
    tpMinute(event) {
        return picker.datePickerMethods.tpMinute.call(this, event);
    },
    tpConfirm(event) {
        return picker.datePickerMethods.tpConfirm.call(this, event);
    },
    tpClose(event) {
        return picker.datePickerMethods.tpClose.call(this, event);
    },
    tpNoop(event) {
        return picker.datePickerMethods.tpNoop.call(this, event);
    },

};

Page(PAGE);
