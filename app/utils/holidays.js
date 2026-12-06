/**
 * 中国法定节假日（放假日期）
 *
 * 为什么要单独弄一张表：驻场补贴是「人在现场才给」的，
 * 元旦、春节、国庆这些日子人回家了，自动补记就不该往上记钱。
 * 否则月底一对账，国庆 7 天凭空多出 7 笔，还得一条条删。
 *
 * 只存「放假」的日期，不管调休上班日——周末本来也不拦，
 * 调休上班那天照常算外勤，不需要特殊处理。
 *
 * 数据来源：国务院办公厅每年 11 月发的放假安排通知。
 * 表按年写死，跨年前补一条即可（不联网、不调 API，离线也能跑）。
 */

const YEARS = {
    2026: [
        { name: '元旦', from: '2026-01-01', to: '2026-01-03' },
        { name: '春节', from: '2026-02-15', to: '2026-02-23' },
        { name: '清明', from: '2026-04-04', to: '2026-04-06' },
        { name: '劳动节', from: '2026-05-01', to: '2026-05-05' },
        { name: '端午', from: '2026-06-19', to: '2026-06-21' },
        { name: '中秋', from: '2026-09-25', to: '2026-09-27' },
        { name: '国庆', from: '2026-10-01', to: '2026-10-07' },
    ],
    2027: [
        { name: '元旦', from: '2027-01-01', to: '2027-01-03' },
        { name: '春节', from: '2027-02-05', to: '2027-02-13' },
        { name: '清明', from: '2027-04-03', to: '2027-04-05' },
        { name: '劳动节', from: '2027-05-01', to: '2027-05-05' },
        { name: '端午', from: '2027-06-09', to: '2027-06-09' },
        { name: '中秋', from: '2027-09-15', to: '2027-09-15' },
        { name: '国庆', from: '2027-10-01', to: '2027-10-07' },
    ],
};

/* ---------------- 展开成「日期 → 节日名」 ---------------- */

function toDate(str) {
    const parts = String(str || '').split('-');
    if (parts.length !== 3) {
        return null;
    }
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    if (!y || !m || !d) {
        return null;
    }
    return new Date(y, m - 1, d);
}

function format(date) {
    const y = date.getFullYear();
    const m = date.getMonth() + 1;
    const d = date.getDate();
    return y + '-' + (m < 10 ? '0' + m : m) + '-' + (d < 10 ? '0' + d : d);
}

/** 建表：{ '2026-10-01': '国庆', ... } */
const MAP = (function () {
    const map = {};
    Object.keys(YEARS).forEach(function (year) {
        YEARS[year].forEach(function (item) {
            let cursor = toDate(item.from);
            const end = toDate(item.to) || cursor;
            if (!cursor) {
                return;
            }
            // 用循环而不是算天数：跨月也照样展开，不会因为月末少一天
            while (cursor && cursor <= end) {
                map[format(cursor)] = item.name;
                cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
            }
        });
    });
    return map;
})();

/** 这一天是不是法定节假日 */
function isHoliday(day) {
    return !!MAP[String(day || '')];
}

/** 节日名，不是节假日返回空 */
function holidayName(day) {
    return MAP[String(day || '')] || '';
}

/** 某个区间里落在节假日上的日期 */
function inRange(from, to) {
    const out = [];
    let cursor = toDate(from);
    const end = toDate(to);
    if (!cursor || !end) {
        return out;
    }
    while (cursor <= end) {
        const key = format(cursor);
        if (MAP[key]) {
            out.push({ day: key, name: MAP[key] });
        }
        cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
    }
    return out;
}

/** 这一年有没有录过数据，设置页拿来做提示 */
function known(year) {
    return !!YEARS[Number(year)];
}

/** 支持到哪一年，用于提示用户升级 */
function maxYear() {
    return Math.max.apply(
        null,
        Object.keys(YEARS).map(function (y) {
            return Number(y);
        })
    );
}

module.exports = {
    YEARS,
    isHoliday,
    holidayName,
    inRange,
    known,
    maxYear,
};
