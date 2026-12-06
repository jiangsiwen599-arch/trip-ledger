// 页内选择器：不依赖原生 <picker>、<switch>，也不依赖 template / fixed 定位
const dateUtil = require('./date');

const HOURS = [];
for (let i = 0; i < 24; i += 1) {
    HOURS.push(i < 10 ? '0' + i : String(i));
}

const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];

const KEYS = ['dp', 'dp2', 'dp3', 'tp', 'tp2', 'lp', 'lp2'];

function pad2(value) {
    return value < 10 ? '0' + value : String(value);
}

function monthKeyOf(dateStr) {
    return String(dateStr || '').slice(0, 7);
}

/**
 * 生成一个月的日历格子（周一开头，固定 6 行 = 42 格）
 * monthKey 为空时用 value 的月份，再退回今天
 */
function buildCalendar(value, monthKey) {
    const base = monthKeyOf(monthKey) || monthKeyOf(value) || monthKeyOf(dateUtil.today());
    const parts = base.split('-');
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const todayStr = dateUtil.today();

    const first = new Date(year, month - 1, 1);
    // getDay(): 0 是周日；换成周一起算的偏移
    const offset = (first.getDay() + 6) % 7;

    const cells = [];
    for (let i = 0; i < 42; i += 1) {
        const cursor = new Date(year, month - 1, 1 - offset + i);
        const dateStr = dateUtil.format(cursor);
        cells.push({
            date: dateStr,
            day: cursor.getDate(),
            inMonth: cursor.getMonth() === month - 1,
            isToday: dateStr === todayStr,
            isOn: dateStr === value,
        });
    }

    return {
        monthKey: base,
        monthLabel: year + '年 ' + month + '月',
        cells: cells,
    };
}

/** 切换月份，返回新的 monthKey */
function shiftMonth(monthKey, delta) {
    const base = monthKeyOf(monthKey) || monthKeyOf(dateUtil.today());
    const parts = base.split('-');
    const date = new Date(Number(parts[0]), Number(parts[1]) - 1 + delta, 1);
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1);
}

/** 当前展开的是哪个面板（同页可能有多个，靠 data-target 区分） */
function openKey(page, first) {
    const keys = [first, first + '2', first + '3'];
    for (let i = 0; i < keys.length; i += 1) {
        const state = page.data[keys[i]];
        if (state && state.show) {
            return keys[i];
        }
    }
    return first;
}

/** 打开一个面板时，把同族其它面板收起来 */
function closeSiblings(page, patch, prefix, key) {
    const keys = [prefix, prefix + '2', prefix + '3'];
    for (let i = 0; i < keys.length; i += 1) {
        const name = keys[i];
        const state = page.data[name];
        if (name !== key && state && state.show) {
            patch[name] = Object.assign({}, state, { show: false });
        }
    }
}

function emptyState() {
    return {
        show: false,
        field: '',
        extra: '',
        value: '',
        monthKey: '',
        monthLabel: '',
        cells: [],
    };
}

function emptyTimeState() {
    return {
        show: false,
        field: 'time',
        hour: '20',
        minute: '00',
        hours: HOURS,
        minutes: MINUTES,
    };
}

function emptyListState() {
    return { show: false, field: 'list', value: '', items: [] };
}

/**
 * 页内选择器方法。
 * 页面只需字面转发（picker.datePickerMethods.xxx.call(this, event)），
 * 并实现 applyPicked({ field, extra, value }) 把选中的值写回自己的 data。
 */
const datePickerMethods = {
    // ---------- 日期 ----------
    dpOpen(event) {
        const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
        const key = dataset.target || 'dp';
        const value = dataset.value || dateUtil.today();
        const calendar = buildCalendar(value);
        const patch = {};
        closeSiblings(this, patch, 'dp', key);
        patch[key] = {
            show: true,
            field: dataset.field || 'date',
            extra: dataset.extra || '',
            value: value,
            monthKey: calendar.monthKey,
            monthLabel: calendar.monthLabel,
            cells: calendar.cells,
        };
        this.setData(patch);
    },

    dpShift(event) {
        const delta = Number((event.currentTarget.dataset || {}).delta) || 1;
        const key = openKey(this, 'dp');
        const state = this.data[key];
        if (!state) {
            return;
        }
        const calendar = buildCalendar(state.value, shiftMonth(state.monthKey, delta));
        const patch = {};
        patch[key] = Object.assign({}, state, {
            show: true,
            monthKey: calendar.monthKey,
            monthLabel: calendar.monthLabel,
            cells: calendar.cells,
        });
        this.setData(patch);
    },

    dpPick(event) {
        const value = (event.currentTarget.dataset || {}).date;
        if (!value) {
            return;
        }
        const key = openKey(this, 'dp');
        const state = this.data[key];
        const patch = {};
        patch[key] = Object.assign({}, state, { show: false });
        this.setData(patch);
        this.applyPicked({
            field: state.field,
            extra: state.extra,
            value: value,
        });
    },

    dpPickToday() {
        const key = openKey(this, 'dp');
        const state = this.data[key];
        const value = dateUtil.today();
        const calendar = buildCalendar(value);
        const patch = {};
        patch[key] = Object.assign({}, state, {
            show: false,
            monthKey: calendar.monthKey,
            monthLabel: calendar.monthLabel,
            cells: calendar.cells,
        });
        this.setData(patch);
        this.applyPicked({
            field: state.field,
            extra: state.extra,
            value: value,
        });
    },

    dpClose() {
        const key = openKey(this, 'dp');
        const patch = {};
        patch[key] = Object.assign({}, this.data[key], { show: false });
        this.setData(patch);
    },

    dpNoop() {},

    // ---------- 时间 ----------
    tpOpen(event) {
        const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
        const key = dataset.target || 'tp';
        const value = dataset.value || '20:00';
        const parts = String(value).split(':');
        const patch = {};
        closeSiblings(this, patch, 'tp', key);
        patch[key] = {
            show: true,
            field: dataset.field || 'time',
            hour: parts[0] || '20',
            minute: parts[1] || '00',
            hours: HOURS,
            minutes: MINUTES,
        };
        this.setData(patch);
    },

    tpHour(event) {
        const key = openKey(this, 'tp');
        const value = (event.currentTarget.dataset || {}).value;
        const patch = {};
        patch[key] = Object.assign({}, this.data[key], { hour: value });
        this.setData(patch);
    },

    tpMinute(event) {
        const key = openKey(this, 'tp');
        const value = (event.currentTarget.dataset || {}).value;
        const patch = {};
        patch[key] = Object.assign({}, this.data[key], { minute: value });
        this.setData(patch);
    },

    tpConfirm() {
        const key = openKey(this, 'tp');
        const state = this.data[key];
        const patch = {};
        patch[key] = Object.assign({}, state, { show: false });
        this.setData(patch);
        this.applyPicked({
            field: state.field,
            extra: 'time',
            value: state.hour + ':' + state.minute,
        });
    },

    tpClose() {
        const key = openKey(this, 'tp');
        const patch = {};
        patch[key] = Object.assign({}, this.data[key], { show: false });
        this.setData(patch);
    },

    tpNoop() {},

    // ---------- 列表 ----------
    lpOpen(event) {
        const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
        const key = dataset.target || 'lp';
        const patch = {};
        closeSiblings(this, patch, 'lp', key);
        patch[key] = {
            show: true,
            field: dataset.field || 'list',
            value: dataset.value || '',
            items: dataset.items || [],
        };
        this.setData(patch);
    },

    lpPick(event) {
        const key = openKey(this, 'lp');
        const state = this.data[key];
        const patch = {};
        patch[key] = Object.assign({}, state, { show: false });
        this.setData(patch);
        this.applyPicked({
            field: state.field,
            extra: 'list',
            value: (event.currentTarget.dataset || {}).value,
        });
    },

    lpClose() {
        const key = openKey(this, 'lp');
        const patch = {};
        patch[key] = Object.assign({}, this.data[key], { show: false });
        this.setData(patch);
    },

    lpNoop() {},
};

module.exports = {
    HOURS,
    MINUTES,
    buildCalendar,
    shiftMonth,
    emptyState,
    emptyTimeState,
    emptyListState,
    datePickerMethods,
};
