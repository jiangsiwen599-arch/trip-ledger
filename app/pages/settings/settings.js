const store = require('../../utils/store');
const picker = require('../../utils/picker');
const money = require('../../utils/money');
const dateUtil = require('../../utils/date');
const recurring = require('../../utils/recurring');
const notify = require('../../utils/notify');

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

function notifyReasonText(reason) {
    if (reason === 'unsupported') {
        return '这个版本没有系统通知能力';
    }
    if (reason === 'denied') {
        return '通知权限被拒绝，去 设置 → 通知 → 差旅流水 里打开';
    }
    if (reason === 'not-granted') {
        return '还没拿到通知权限';
    }
    if (reason === 'schedule-failed') {
        return '系统拒绝了排期，检查一下时间设置';
    }
    return '排期失败';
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
        notifySupported: false,
        notifyStatus: 'unknown',
        notifyText: '未知状态',
        notifyBusy: false,

        // 驻场自动补贴
        autoOn: false,
        autoPlace: '',
        autoStart: '',
        autoEnd: '',
        autoText: '未开启',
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
                notifySupported: false,
                notifyStatus: 'unsupported',
                notifyText: notifyTextOf('unsupported'),
            });
            return;
        }
        this.setData({ notifySupported: true });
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

    handleNotifyTest() {
        const self = this;
        if (this.data.notifyBusy) {
            return;
        }
        this.setData({ notifyBusy: true });
        notify.sendTest().then(function (res) {
            self.setData({
                notifyBusy: false,
                notifyStatus: res.permission || self.data.notifyStatus,
                notifyText: notifyTextOf(res.permission || self.data.notifyStatus),
                tipText: res.ok ? '已发出，6 秒后到（锁屏也看得到）' : '发不出去：' + notifyReasonText(res.reason),
            });
            if (res.ok) {
                // 刚拿到权限，顺手把正式提醒排上
                self.applyNotify();
            }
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
        this.setData({ tipText: on ? '已开启：每天自动补一笔补贴' : '已关闭自动补贴' });
    },

    handleAutoPlaceBlur(event) {
        const place = (event.detail.value || '').trim();
        this.saveAuto({ place: place });
        if (!place) {
            this.setData({ tipText: '填一下驻场地点，自动补贴要用它做城市' });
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
            this.setData({ tipText: '已清空' });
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
