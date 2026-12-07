const dateUtil = require('./date');
const money = require('./money');
const store = require('./store');

function sortAsc(list) {
    return list.slice().sort(function (a, b) {
        const da = a.date || '';
        const db = b.date || '';
        if (da !== db) {
            return da < db ? -1 : 1;
        }
        return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
    });
}

function sortDesc(list) {
    return sortAsc(list).reverse();
}

/** 当前所在地：最后一条带终点的记录，其次最后一条带城市的记录 */
function currentPlace(legs) {
    const asc = sortAsc(legs);
    for (let i = asc.length - 1; i >= 0; i -= 1) {
        const leg = asc[i];
        if (leg.toPlace) {
            return {
                place: leg.toPlace,
                sinceDate: leg.date || '',
                sinceText: leg.date ? dateUtil.dayLabel(leg.date) : '',
                via: leg.fromPlace ? leg.fromPlace + ' → ' + leg.toPlace : leg.toPlace,
            };
        }
    }
    for (let i = asc.length - 1; i >= 0; i -= 1) {
        const leg = asc[i];
        if (leg.city) {
            return {
                place: leg.city,
                sinceDate: leg.date || '',
                sinceText: leg.date ? dateUtil.dayLabel(leg.date) : '',
                via: leg.city,
            };
        }
    }
    return null;
}

/**
 * 住宿的离店日。
 * 一张住宿发票管的是「入住日 → 离店日」这一段，不是某一天。
 * 老数据没存 endDate 时，用 入住日 + 晚数 推。
 */
function hotelEndDate(leg) {
    const start = leg.date || '';
    if (leg.category !== 'hotel') {
        return start;
    }
    const stored = leg.endDate || '';
    if (start && stored && stored > start) {
        return stored;
    }
    const nights = Math.max(1, Number(leg.nights) || 1);
    return start ? dateUtil.addDays(start, nights) : '';
}

/** 住宿实际占住的日期（住 N 晚占 N 天，离店那天不算住） */
function hotelCoverDays(leg) {
    const start = leg.date || '';
    if (!start) {
        return [];
    }
    if (leg.category !== 'hotel') {
        return [start];
    }
    const end = hotelEndDate(leg);
    const lastNight = end ? dateUtil.addDays(end, -1) : start;
    if (!end || lastNight <= start) {
        return [start];
    }
    return dateUtil.eachDay(start, lastNight);
}

/** 一条记录占据的日期区间：[首日, 末日] */
function spanOf(leg) {
    const start = leg.date || '';
    if (!start) {
        return null;
    }
    // 一笔补贴可能顶好几天（手记时天数填 4），单据和轴上要按区间显示
    if (leg.category === 'subsidy') {
        const days = Math.max(1, Number(leg.days) || 1);
        return { start: start, end: days > 1 ? dateUtil.addDays(start, days - 1) : start };
    }
    if (leg.category !== 'hotel') {
        return { start: start, end: start };
    }
    const end = hotelEndDate(leg) || start;
    const lastNight = dateUtil.addDays(end, -1);
    return { start: start, end: lastNight < start ? start : lastNight };
}

/** 连续出差：从最后一条记录日期往前推，日期连续的链条 */
function tripStreak(legs, homeBase) {
    const empty = { active: false, days: 0, sinceDate: '', untilDate: '', totalCents: 0, totalText: '0.00', legCount: 0, arrivedHome: false };
    if (!legs.length) {
        return empty;
    }
    // 日期链：住宿覆盖的每一天都算「这天在外面」，否则半夜没别的记录链就断了
    // 但未来日期（提前订的房/票）不参与「今天是第几天」
    const todayStr = dateUtil.today();
    const daySet = {};
    const coveredByHotel = {};
    legs.forEach(function (leg) {
        if (!leg.date || leg.date > todayStr) {
            return;
        }
        daySet[leg.date] = true;
        if (leg.category === 'hotel') {
            const days = hotelCoverDays(leg);
            days.forEach(function (day, index) {
                if (day > todayStr) {
                    return;
                }
                daySet[day] = true;
                if (index > 0) {
                    coveredByHotel[day] = true;
                }
            });
        }
    });
    const dates = Object.keys(daySet).sort();
    if (!dates.length) {
        return empty;
    }

    const lastDate = dates[dates.length - 1];
    const gapToToday = dateUtil.dayCount(lastDate, dateUtil.today()) - 1;

    // 最后一段路回到常驻地，就算这趟结束了，不用再靠时间猜
    const asc = sortAsc(legs);
    let lastTo = '';
    for (let i = asc.length - 1; i >= 0; i -= 1) {
        if (asc[i].toPlace) {
            lastTo = asc[i].toPlace;
            break;
        }
    }
    const base = String(homeBase || '').trim();
    const arrivedHome = !!(base && lastTo && lastTo.indexOf(base) >= 0);

    const active = !arrivedHome && gapToToday <= 2;

    let cursor = lastDate;
    const chain = [];
    while (daySet[cursor]) {
        chain.unshift(cursor);
        cursor = dateUtil.addDays(cursor, -1);
    }

    // 金额只算一次：按记录自己的日期是否落在链区间内判断，住宿不会因为覆盖多天被重复累加
    const chainStart = chain[0];
    let totalCents = 0;
    let legCount = 0;
    legs.forEach(function (leg) {
        const span = spanOf(leg);
        if (!span) {
            return;
        }
        if (span.end < chainStart || span.start > lastDate) {
            return;
        }
        totalCents += Number(leg.amountCents) || 0;
        legCount += 1;
    });

    return {
        active: active,
        arrivedHome: arrivedHome,
        days: chain.length,
        sinceDate: chain[0],
        untilDate: lastDate,
        totalCents: totalCents,
        totalText: money.format(totalCents),
        legCount: legCount,
        gapToToday: gapToToday,
        hotelCoveredDays: Object.keys(coveredByHotel).length,
    };
}

/** 未归档进任何报销单的流水 */
function pendingLegs(legs, reports) {
    const filed = {};
    reports.forEach(function (report) {
        (report.legIds || []).forEach(function (id) {
            filed[id] = true;
        });
    });
    return legs.filter(function (leg) {
        return !filed[leg.id];
    });
}

/** 最近的路段，用于线路条 */
function recentRoutes(legs, limit) {
    const size = limit || 6;
    const asc = sortAsc(legs);
    const routes = [];
    for (let i = asc.length - 1; i >= 0 && routes.length < size; i -= 1) {
        const leg = asc[i];
        const category = store.categoryOf(leg.category);
        if (leg.category !== 'train' && leg.category !== 'flight' && leg.category !== 'taxi') {
            continue;
        }
        if (!leg.fromPlace && !leg.toPlace) {
            continue;
        }
        routes.unshift({
            id: leg.id,
            from: leg.fromPlace || '—',
            to: leg.toPlace || '—',
            short: category.short,
            tone: category.tone,
            dayText: leg.date ? dateUtil.dayLabel(leg.date) : '',
        });
    }
    return routes;
}

/**
 * 是否落在报销区间内。
 * 住宿按「区间相交」判定：跨月的那张 11/30→12/2 的票，
 * 框 12/1~12/5 也得能被框进来，否则这笔就永远报不掉。
 */
function inRange(leg, from, to) {
    const span = spanOf(leg);
    if (!span) {
        return false;
    }
    if (from && span.end < from) {
        return false;
    }
    if (to && span.start > to) {
        return false;
    }
    return true;
}

function pickRange(legs, from, to) {
    return sortAsc(legs.filter(function (leg) {
        return inRange(leg, from, to);
    }));
}

function monthSummary(legs, monthKey) {
    const list = legs.filter(function (leg) {
        return (leg.date || '').slice(0, 7) === monthKey;
    });
    let cents = 0;
    const days = {};
    list.forEach(function (leg) {
        cents += Number(leg.amountCents) || 0;
        if (leg.date) {
            days[leg.date] = true;
        }
    });
    return {
        monthKey: monthKey,
        totalCents: cents,
        totalText: money.format(cents),
        count: list.length,
        activeDays: Object.keys(days).length,
        legs: list,
    };
}

function yearSummary(legs, year) {
    const prefix = String(year) + '-';
    const list = legs.filter(function (leg) {
        return (leg.date || '').indexOf(prefix) === 0;
    });
    let cents = 0;
    const months = {};
    const days = {};
    const cities = {};
    list.forEach(function (leg) {
        cents += Number(leg.amountCents) || 0;
        if (leg.date) {
            const m = leg.date.slice(0, 7);
            months[m] = (months[m] || 0) + (Number(leg.amountCents) || 0);
            days[leg.date] = true;
        }
        const city = leg.toPlace || leg.city;
        if (city) {
            cities[city] = (cities[city] || 0) + (Number(leg.amountCents) || 0);
        }
    });

    const monthList = [];
    for (let m = 1; m <= 12; m += 1) {
        const key = String(year) + '-' + (m < 10 ? '0' + m : String(m));
        const value = months[key] || 0;
        monthList.push({
            key: key,
            label: m + '月',
            cents: value,
            text: money.format(value),
            hasData: value > 0,
        });
    }
    let maxCents = 0;
    monthList.forEach(function (item) {
        if (item.cents > maxCents) {
            maxCents = item.cents;
        }
    });
    monthList.forEach(function (item) {
        item.height = maxCents > 0 ? Math.max(4, Math.round((item.cents / maxCents) * 100)) : 4;
    });

    const cityList = Object.keys(cities).map(function (name) {
        return { name: name, cents: cities[name], text: money.format(cities[name]) };
    }).sort(function (a, b) {
        return b.cents - a.cents;
    }).slice(0, 6);

    const avg = Object.keys(days).length > 0 ? Math.round(cents / Object.keys(days).length) : 0;

    return {
        year: year,
        totalCents: cents,
        totalText: money.format(cents),
        count: list.length,
        activeDays: Object.keys(days).length,
        avgText: money.format(avg),
        months: monthList,
        cities: cityList,
    };
}

module.exports = {
    sortAsc,
    sortDesc,
    currentPlace,
    tripStreak,
    hotelEndDate,
    hotelCoverDays,
    spanOf,
    pendingLegs,
    recentRoutes,
    pickRange,
    inRange,
    monthSummary,
    yearSummary,
};
