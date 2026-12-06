const store = require('../../utils/store');
const picker = require('../../utils/picker');
const money = require('../../utils/money');
const dateUtil = require('../../utils/date');
const recurring = require('../../utils/recurring');

const NEW_ID = '__new__';

const PILL_TEXT = {
    overdue: 'p-overdue',
    due: 'p-due',
    soon: 'p-soon',
    ok: 'p-ok',
    ended: 'p-ended',
};

function draftOf(bill) {
    return {
        id: bill.id || '',
        isNew: !bill.id,
        mode: bill.mode || 'recurring',
        name: bill.name || '',
        amount: bill.amountCents ? money.centsToInput(bill.amountCents) : '',
        cycle: bill.cycle || 'month',
        every: String(bill.every || 1),
        startDate: bill.startDate || dateUtil.today(),
        endDate: bill.endDate || '',
    };
}

/** 一条账单 → 一行列表要显示的东西 */
function decorate(bill, today) {
    const status = recurring.billStatus(bill, today);
    const amountCents = Number(bill.amountCents) || 0;
    const view = {
        id: bill.id,
        name: bill.name || '未命名',
        mode: bill.mode === 'upfront' ? 'upfront' : 'recurring',
        statusKey: status.key,
        statusClass: PILL_TEXT[status.key] || 'p-ok',
        statusText: status.text,
        amountText: amountCents > 0 ? money.format(amountCents) : '',
        headline: '',
        sub: '',
    };
    if (view.mode === 'upfront') {
        const info = recurring.upfrontInfo(bill);
        const share = recurring.upfrontMonthShare(bill, dateUtil.monthKeyOf(today));
        view.headline = '租期 ' + dateUtil.dayLabel(bill.startDate) + ' → ' + dateUtil.dayLabel(bill.endDate)
            + (info.days ? ' · ' + info.days + ' 天' : '');
        view.sub = '日均 ¥' + info.dailyText + ' · 本月摊 ¥' + share.text;
    } else {
        view.headline = recurring.cycleText(bill.cycle, bill.every)
            + ' · 下次 ' + (status.nextDate ? dateUtil.dayLabel(status.nextDate) : '—');
        view.sub = bill.lastPaidDate ? '上次记 ' + dateUtil.dayLabel(bill.lastPaidDate) : '还没记过';
    }
    return view;
}

const PAGE = {
    data: {
        dp: picker.emptyState(),
        groups: [],
        openId: '',
        draft: null,
        confirmShow: false,
        tipText: '',
        monthlyText: '0.00',
        emptyAll: true,
        hasDue: false,
    },

    onShow() {
        this.rebuild();
    },

    rebuild() {
        const bills = store.billStore.list().data;
        const today = dateUtil.today();
        const views = bills.map(function (bill) {
            return decorate(bill, today);
        });

        // 新建中的草稿也要占一行，否则点「添加」看不到表单
        const openId = this.data.openId;
        if (openId === NEW_ID && this.data.draft) {
            views.push({
                id: NEW_ID,
                name: this.data.draft.name || '新账单',
                mode: this.data.draft.mode,
                statusKey: 'ok',
                statusClass: 'p-ok',
                statusText: '未保存',
                amountText: '',
                headline: '填好下面的信息再点保存',
                sub: '',
            });
        }

        let monthlyCents = 0;
        let hasDue = false;
        views.forEach(function (view) {
            if (view.statusKey === 'due' || view.statusKey === 'overdue') {
                hasDue = true;
            }
        });
        bills.forEach(function (bill) {
            if (bill.mode === 'upfront') {
                monthlyCents += recurring.upfrontMonthShare(bill, dateUtil.monthKeyOf(today)).cents;
            }
        });

        this.setData({
            groups: [
                {
                    key: 'upfront',
                    title: '一次性预付',
                    rows: views.filter(function (view) {
                        return view.mode === 'upfront';
                    }),
                    addText: '+ 添加房租',
                    tip: '一次付清的一大笔，按天摊开看',
                },
                {
                    key: 'recurring',
                    title: '按周期',
                    rows: views.filter(function (view) {
                        return view.mode !== 'upfront';
                    }),
                    addText: '+ 添加账单',
                    tip: '水电、物业，按周或按月记一次',
                },
            ],
            emptyAll: views.length === 0,
            hasDue: hasDue,
            monthlyText: money.format(monthlyCents),
        });
    },

    handleOpen(event) {
        const id = event.currentTarget.dataset.id;
        if (!id || id === NEW_ID) {
            return;
        }
        if (this.data.openId === id) {
            this.setData({ openId: '', draft: null, tipText: '' });
            return;
        }
        const result = store.billStore.getById(id);
        if (result.error) {
            this.setData({ tipText: '找不到这条账单' });
            return;
        }
        this.setData({ openId: id, draft: draftOf(result.data), tipText: '' });
    },

    handleNew(event) {
        const mode = event.currentTarget.dataset.mode;
        this.setData({
            openId: NEW_ID,
            draft: {
                id: '',
                isNew: true,
                mode: mode,
                name: '',
                amount: '',
                cycle: 'month',
                every: '1',
                startDate: dateUtil.today(),
                endDate: mode === 'upfront' ? dateUtil.addMonths(dateUtil.today(), 12) : '',
            },
            tipText: '',
        });
        this.rebuild();
    },

    handleField(event) {
        const field = event.currentTarget.dataset.field;
        const draft = Object.assign({}, this.data.draft);
        draft[field] = event.detail.value;
        this.setData({ draft: draft });
        if (field === 'name') {
            this.rebuild();
        }
    },

    handleCycle(event) {
        const draft = Object.assign({}, this.data.draft);
        draft.cycle = event.currentTarget.dataset.key;
        this.setData({ draft: draft });
    },

    applyPicked(picked) {
        const field = picked.field;
        if (!field || !picked.value) {
            return;
        }
        const draft = Object.assign({}, this.data.draft);
        draft[field] = picked.value;
        this.setData({ draft: draft });
        this.rebuild();
    },

    handleClearDate(event) {
        const field = event.currentTarget.dataset.field;
        const draft = Object.assign({}, this.data.draft);
        draft[field] = '';
        this.setData({ draft: draft });
    },

    validate() {
        const draft = this.data.draft;
        if (!draft) {
            return '没有可保存的内容';
        }
        const name = String(draft.name || '').trim();
        if (!name) {
            return '给这个账单起个名字，比如「电费」';
        }
        const amountCents = money.inputToCents(draft.amount);
        if (amountCents <= 0) {
            return '把金额填上';
        }
        if (!draft.startDate) {
            return draft.mode === 'upfront' ? '填一下起租日' : '填一下首次交费日';
        }
        if (draft.mode === 'upfront') {
            if (!draft.endDate) {
                return '填一下到期日，才能算出每天摊多少';
            }
            if (draft.endDate <= draft.startDate) {
                return '到期日要晚于起租日';
            }
        } else if (draft.endDate && draft.endDate < draft.startDate) {
            return '结束日不能早于首次交费日';
        }
        return '';
    },

    handleSave() {
        const draft = this.data.draft;
        const error = this.validate();
        if (error) {
            this.setData({ tipText: error });
            return;
        }
        const existing = draft.isNew ? null : store.billStore.getById(draft.id).data;
        const now = Date.now();
        const payload = {
            id: draft.isNew ? store.genId('b_') : draft.id,
            name: String(draft.name).trim(),
            mode: draft.mode,
            amountCents: money.inputToCents(draft.amount),
            cycle: draft.mode === 'upfront' ? 'month' : draft.cycle,
            every: draft.mode === 'upfront' ? 1 : Math.max(1, Number(draft.every) || 1),
            anchor: draft.startDate,
            startDate: draft.startDate,
            endDate: draft.endDate || '',
            category: 'housing',
            lastPaidDate: existing ? (existing.lastPaidDate || '') : '',
            updatedAt: now,
        };
        if (draft.isNew) {
            payload.createdAt = now;
        }
        const result = draft.isNew
            ? store.billStore.create(payload)
            : store.billStore.update(payload.id, payload);
        if (result.error) {
            this.setData({ tipText: '保存失败，再试一次' });
            return;
        }
        this.setData({ openId: '', draft: null, tipText: '已保存：' + payload.name });
        this.rebuild();
    },

    handleAskRemove() {
        if (!this.data.draft || this.data.draft.isNew) {
            this.setData({ openId: '', draft: null });
            return;
        }
        this.setData({ confirmShow: true });
    },

    cancelRemove() {
        this.setData({ confirmShow: false });
    },

    doRemove() {
        const draft = this.data.draft;
        this.setData({ confirmShow: false });
        if (!draft || !draft.id) {
            return;
        }
        const result = store.billStore.remove(draft.id);
        if (result.error) {
            this.setData({ tipText: '删除失败，再试一次' });
            return;
        }
        this.setData({ openId: '', draft: null, tipText: '已删除' });
        this.rebuild();
    },

    /** 从账单直接去记一笔，名称和金额带过去，省得重打 */
    handlePay() {
        const draft = this.data.draft;
        if (!draft) {
            return;
        }
        if (draft.isNew) {
            this.setData({ tipText: '先保存账单，再去记这一笔' });
            return;
        }
        const query = [
            'category=housing',
            'note=' + encodeURIComponent(String(draft.name || '').trim()),
            'amount=' + encodeURIComponent(String(draft.amount || '')),
            'bill=' + encodeURIComponent(draft.id),
        ].join('&');
        wx.navigateTo({ url: '/pages/entry/entry?' + query });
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
