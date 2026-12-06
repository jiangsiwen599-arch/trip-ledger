const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad(value) {
    return value < 10 ? '0' + value : String(value);
}

function today() {
    const now = new Date();
    return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

function nowStamp() {
    return Date.now();
}

function parse(dateStr) {
    if (!dateStr) {
        return null;
    }
    const parts = String(dateStr).split('-');
    if (parts.length !== 3) {
        return null;
    }
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

function format(date) {
    if (!date) {
        return '';
    }
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

function weekday(dateStr) {
    const date = parse(dateStr);
    return date ? WEEKDAYS[date.getDay()] : '';
}

/** 含首尾的天数 */
function dayCount(start, end) {
    const from = parse(start);
    const to = parse(end || start);
    if (!from || !to) {
        return 0;
    }
    const diff = Math.round((to.getTime() - from.getTime()) / 86400000);
    return diff < 0 ? 0 : diff + 1;
}

function monthKeyOf(dateStr) {
    return String(dateStr || '').slice(0, 7);
}

function monthLabel(monthKey) {
    if (!monthKey) {
        return '';
    }
    const parts = monthKey.split('-');
    return Number(parts[1]) + '月';
}

function dayLabel(dateStr) {
    if (!dateStr) {
        return '';
    }
    const parts = String(dateStr).split('-');
    return parts[1] + '/' + parts[2];
}

function addDays(dateStr, days) {
    const date = parse(dateStr);
    if (!date) {
        return dateStr;
    }
    date.setDate(date.getDate() + days);
    return format(date);
}

/** 生成开始到结束之间的每一天（含首尾，默认最多 60 天，可指定上限） */
function eachDay(start, end, max) {
    const limit = max === undefined ? 60 : max;
    const list = [];
    const total = Math.min(dayCount(start, end), limit);
    for (let i = 0; i < total; i += 1) {
        list.push(addDays(start, i));
    }
    return list;
}

/**
 * 按月推进。
 * 31 号 + 1 个月落到 2 月时，钳到当月最后一天（2/28 或 2/29），不会溢出到 3 月。
 */
function addMonths(dateStr, months) {
    const date = parse(dateStr);
    if (!date) {
        return dateStr;
    }
    const year = date.getFullYear();
    const monthIndex = date.getMonth() + (Number(months) || 0);
    const day = date.getDate();
    const lastDay = new Date(year, monthIndex + 1, 0).getDate();
    return format(new Date(year, monthIndex, Math.min(day, lastDay)));
}

/** 两个日期相差几个月（只看年月） */
function monthDiff(from, to) {
    const a = parse(from);
    const b = parse(to);
    if (!a || !b) {
        return 0;
    }
    return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

function currentYear() {
    return new Date().getFullYear();
}

module.exports = {
    today,
    nowStamp,
    parse,
    format,
    weekday,
    dayCount,
    monthKeyOf,
    monthLabel,
    dayLabel,
    addDays,
    eachDay,
    addMonths,
    monthDiff,
    currentYear,
};
