const money = require('./money');
const dateUtil = require('./date');
const store = require('./store');
const ledger = require('./ledger');

/** 把一条流水转成可直接渲染的展示对象 */
function decorate(leg) {
    const category = store.categoryOf(leg.category);
    const amountCents = Number(leg.amountCents) || 0;
    const from = leg.fromPlace || '';
    const to = leg.toPlace || '';
    const route = from || to ? from + ' → ' + to : '';
    const photoCount = Number(leg.photoCount) || 0;
    const hotelEnd = ledger.hotelEndDate(leg);
    const spanOfLeg = ledger.spanOf(leg);
    const isMultiDay = !!(spanOfLeg && spanOfLeg.end > spanOfLeg.start);

    const view = {
        id: leg.id,
        date: leg.date || '',
        category: leg.category,
        categoryName: category.name,
        categoryShort: category.short,
        tone: category.tone,
        dotColor: category.color,
        amountCents: amountCents,
        amountText: money.format(amountCents),
        dayText: leg.date ? dateUtil.dayLabel(leg.date) : '—',
        weekdayText: leg.date ? dateUtil.weekday(leg.date) : '',
        // 跨天住宿一行顶多天，单据上用它代替单个日期
        spanText: isMultiDay
            ? dateUtil.dayLabel(spanOfLeg.start) + '→' + dateUtil.dayLabel(spanOfLeg.end)
            : (leg.date ? dateUtil.dayLabel(leg.date) : '—'),
        // 单据列窄，同月就省掉月份：01/15-17
        spanShort: isMultiDay
            ? (spanOfLeg.start.slice(0, 7) === spanOfLeg.end.slice(0, 7)
                ? dateUtil.dayLabel(spanOfLeg.start) + '-' + spanOfLeg.end.slice(8)
                : dateUtil.dayLabel(spanOfLeg.start) + '-' + dateUtil.dayLabel(spanOfLeg.end))
            : (leg.date ? dateUtil.dayLabel(leg.date) : '—'),
        isMultiDay: isMultiDay,
        hotelEndDate: leg.category === 'hotel' ? hotelEnd : '',
        hotelNights: leg.category === 'hotel' ? (Number(leg.nights) || 0) : 0,
        title: '',
        subtitle: '',
        note: leg.note || '',
        photoCount: photoCount,
        createdAt: Number(leg.createdAt) || 0,
    };

    if (leg.category === 'taxi') {
        view.title = route || '打车';
        view.subtitle = leg.note || '';
    } else if (leg.category === 'train') {
        view.title = route || '火车';
        view.subtitle = [leg.vehicleNo, leg.note].filter(Boolean).join(' · ');
    } else if (leg.category === 'flight') {
        view.title = route || '飞机';
        view.subtitle = [leg.vehicleNo, leg.note].filter(Boolean).join(' · ');
    } else if (leg.category === 'hotel') {
        view.title = leg.hotelName || (leg.city ? leg.city + ' 住宿' : '住宿');
        const nights = Number(leg.nights) || 0;
        const unit = Number(leg.unitPriceCents) || 0;
        const parts = [];
        if (leg.city) {
            parts.push(leg.city);
        }
        if (isMultiDay) {
            parts.push(spanOfLeg.start.slice(5).replace('-', '/') + '→' + spanOfLeg.end.slice(5).replace('-', '/') + ' 退房');
        } else if (hotelEnd) {
            parts.push(dateUtil.dayLabel(hotelEnd) + ' 退房');
        }
        if (nights > 0) {
            parts.push(nights + ' 晚');
        }
        if (unit > 0) {
            parts.push('¥' + money.format(unit) + '/晚');
        }
        if (leg.note) {
            parts.push(leg.note);
        }
        view.subtitle = parts.join(' · ');
    } else if (leg.category === 'subsidy') {
        view.title = (leg.city ? leg.city + ' · ' : '') + '出差补贴';
        const days = Number(leg.days) || 0;
        const perDay = Number(leg.perDayCents) || (days > 0 ? Math.round(amountCents / days) : 0);
        view.subtitle = days + ' 天 × ¥' + money.format(perDay) + (leg.standardName ? ' · ' + leg.standardName : '');
    } else if (leg.category === 'meal') {
        view.title = leg.note || (leg.city ? leg.city + ' 餐饮' : '餐饮');
        view.subtitle = leg.city && leg.note ? leg.city : '';
    } else {
        view.title = leg.note || '其他费用';
        view.subtitle = leg.city && leg.note ? leg.city : '';
    }

    if (!view.title) {
        view.title = category.name;
    }
    return view;
}

/** 按日期分组，日期倒序，组内按录入顺序正序 */
function groupByDate(list) {
    const order = [];
    const map = {};

    list.map(decorate).forEach(function (item) {
        const key = item.date || '未记日期';
        if (!map[key]) {
            map[key] = {
                date: key,
                dayText: item.date ? dateUtil.dayLabel(item.date) : '—',
                weekdayText: item.weekdayText || '',
                items: [],
                totalCents: 0,
                totalText: '0.00',
                hotelNights: 0,
            };
            order.push(key);
        }
        map[key].items.push(item);
        map[key].totalCents += item.amountCents;
        map[key].hotelNights += item.hotelNights;
    });

    order.forEach(function (key) {
        const group = map[key];
        group.items.sort(function (a, b) {
            // 补贴是当天「先有的那笔」：先看到 45，再看当天实际花掉多少，
            // 读起来跟「领了补贴 → 花出去」的顺序一致。其余仍按录入先后。
            const sa = a.category === 'subsidy' ? 0 : 1;
            const sb = b.category === 'subsidy' ? 0 : 1;
            if (sa !== sb) {
                return sa - sb;
            }
            return a.createdAt - b.createdAt;
        });
        group.totalText = money.format(group.totalCents);
    });

    order.sort(function (a, b) {
        if (a === '未记日期') {
            return 1;
        }
        if (b === '未记日期') {
            return -1;
        }
        return a < b ? 1 : -1;
    });

    return order.map(function (key) {
        return map[key];
    });
}

/** 汇总：总额、大写、分类构成 */
function summarize(list) {
    const totals = {};
    let sum = 0;
    let photoCount = 0;
    list.forEach(function (leg) {
        const cents = Number(leg.amountCents) || 0;
        const key = leg.category || 'other';
        totals[key] = (totals[key] || 0) + cents;
        sum += cents;
        photoCount += Number(leg.photoCount) || 0;
    });

    const breakdown = store.CATEGORIES.map(function (category) {
        const cents = totals[category.key] || 0;
        return {
            key: category.key,
            name: category.name,
            short: category.short,
            tone: category.tone,
            color: category.color,
            cents: cents,
            text: money.format(cents),
            ratio: sum > 0 ? Math.round((cents / sum) * 100) : 0,
        };
    }).filter(function (item) {
        return item.cents > 0;
    });

    return {
        totalCents: sum,
        totalText: money.format(sum),
        upperText: money.toChinese(sum),
        count: list.length,
        photoCount: photoCount,
        breakdown: breakdown,
    };
}

module.exports = {
    decorate,
    groupByDate,
    summarize,
};
