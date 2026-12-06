/**
 * 首页筛选
 *
 * 要解决的是「这个月花了多少」这种最常问的问题：
 * 一切到某个范围，顶上的总额、下面的明细、待报销都得跟着变，
 * 不能只变一半——那样用户会以为数据错了。
 *
 * 纯函数，不碰存储，方便单测。
 */

const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];

/** 'YYYY-MM' */
function monthKey(dateStr) {
    return String(dateStr || '').slice(0, 7);
}

/** '2026-12' → '2026 年 12 月'；'all' → '全部' */
function monthLabel(key) {
    if (!key || key === 'all') {
        return '全部';
    }
    const parts = String(key).split('-');
    if (parts.length !== 2) {
        return key;
    }
    return parts[0] + ' 年 ' + Number(parts[1]) + ' 月';
}

/** 月份短标签：'12 月'，跨年了带上年份后两位 */
function monthShort(key, currentYear) {
    const parts = String(key).split('-');
    if (parts.length !== 2) {
        return key;
    }
    const month = Number(parts[1]);
    if (currentYear && Number(parts[0]) !== Number(currentYear)) {
        return parts[0].slice(2) + '年' + month + '月';
    }
    return month + ' 月';
}

/**
 * 可选月份：有数据的月份 + 当月，倒序。
 * 没数据的月份不给，省得用户点进去看到一片空白还以为坏了。
 */
function monthOptions(legs, todayStr, limit) {
    const now = String(todayStr || '').slice(0, 7);
    const seen = {};
    const out = [];
    (legs || []).forEach(function (leg) {
        const key = monthKey(leg.date);
        if (key && !seen[key]) {
            seen[key] = true;
            out.push(key);
        }
    });
    if (now && !seen[now]) {
        out.push(now);
    }
    out.sort(function (a, b) {
        return a < b ? 1 : -1;
    });
    const max = Number(limit) || 0;
    return max > 0 ? out.slice(0, max) : out;
}

/** 按范围 + 类型过滤 */
function apply(legs, filter) {
    const f = filter || {};
    const month = f.month && f.month !== 'all' ? f.month : '';
    const category = f.category && f.category !== 'all' ? f.category : '';
    return (legs || []).filter(function (leg) {
        if (month && monthKey(leg.date) !== month) {
            return false;
        }
        if (category && leg.category !== category) {
            return false;
        }
        return true;
    });
}

/** 筛选条件有没有生效（决定要不要在界面上提示「已筛选」） */
function active(filter) {
    const f = filter || {};
    const month = f.month && f.month !== 'all';
    const category = f.category && f.category !== 'all';
    return !!(month || category);
}

/** 一天之内的记录 */
function onDay(legs, day) {
    return (legs || []).filter(function (leg) {
        return leg.date === day;
    });
}

module.exports = {
    months,
    monthKey,
    monthLabel,
    monthShort,
    monthOptions,
    apply,
    active,
    onDay,
};
