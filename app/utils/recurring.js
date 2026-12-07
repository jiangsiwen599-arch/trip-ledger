const dateUtil = require('./date');
const money = require('./money');
const holidays = require('./holidays');

/** 循环单位。账单和记账提醒共用一套，避免两处写法不一致 */
const CYCLES = [
    { key: 'day', name: '天' },
    { key: 'week', name: '周' },
    { key: 'month', name: '月' },
];

/** 一次最多补记多少天补贴，防止把几个月的历史一次性灌进存储 */
const MAX_BACKFILL_DAYS = 92;

function cycleName(key) {
    for (let i = 0; i < CYCLES.length; i += 1) {
        if (CYCLES[i].key === key) {
            return CYCLES[i].name;
        }
    }
    return '天';
}

/** 「每 1 天」显示成「每天」，别写得像参数表 */
function cycleText(cycle, every) {
    const step = Math.max(1, Number(every) || 1);
    if (step === 1) {
        return '每' + cycleName(cycle);
    }
    return '每 ' + step + ' ' + cycleName(cycle);
}

/** 在 anchor 上按周期前进 times 次 */
function advance(anchor, cycle, every, times) {
    const step = Math.max(1, Number(every) || 1);
    const n = Number(times) || 0;
    if (cycle === 'week') {
        return dateUtil.addDays(anchor, 7 * step * n);
    }
    if (cycle === 'month') {
        return dateUtil.addMonths(anchor, step * n);
    }
    return dateUtil.addDays(anchor, step * n);
}

/**
 * 从 anchor 起，第一个 >= from 的周期日。
 * 先按差值估一个序号，再双向微调到「刚好不早于 from」，
 * 这样跨月、月末钳位（31 号落到 2/28）都不会算错。
 */
function occurrenceOnOrAfter(anchor, cycle, every, from) {
    if (!anchor) {
        return '';
    }
    if (!from || from <= anchor) {
        return anchor;
    }
    const step = Math.max(1, Number(every) || 1);
    let index = 0;
    if (cycle === 'week') {
        index = Math.floor(dateUtil.dayCount(anchor, from) / (7 * step));
    } else if (cycle === 'month') {
        index = Math.floor(dateUtil.monthDiff(anchor, from) / step);
    } else {
        index = Math.floor(dateUtil.dayCount(anchor, from) / step);
    }
    if (index < 0) {
        index = 0;
    }
    let cursor = advance(anchor, cycle, step, index);
    let guard = 0;
    while (cursor > from && index > 0 && guard < 500) {
        index -= 1;
        cursor = advance(anchor, cycle, step, index);
        guard += 1;
    }
    while (cursor < from && guard < 500) {
        index += 1;
        cursor = advance(anchor, cycle, step, index);
        guard += 1;
    }
    return cursor;
}

/** 严格在 dateStr 之后的第一个周期日 */
function nextOccurrenceAfter(anchor, cycle, every, dateStr) {
    if (!anchor) {
        return '';
    }
    return occurrenceOnOrAfter(anchor, cycle, every, dateUtil.addDays(dateStr || anchor, 1));
}

/* ==========================================================================
   记账提醒：不是催缴费，是提醒「今天该把账记上」
   ========================================================================== */

function reminderConfig(raw) {
    const cfg = raw || {};
    return {
        on: !!cfg.on,
        time: /^\d{2}:\d{2}$/.test(String(cfg.time || '')) ? cfg.time : '20:00',
        cycle: cfg.cycle === 'week' || cfg.cycle === 'month' ? cfg.cycle : 'day',
        every: Math.max(1, Number(cfg.every) || 1),
        startDate: cfg.startDate || '',
        endDate: cfg.endDate || '',
    };
}

/** 今天是否落在提醒节奏上 */
function reminderHit(raw, todayStr) {
    const cfg = reminderConfig(raw);
    if (!cfg.on || !todayStr) {
        return false;
    }
    if (cfg.startDate && todayStr < cfg.startDate) {
        return false;
    }
    if (cfg.endDate && todayStr > cfg.endDate) {
        return false;
    }
    const anchor = cfg.startDate || todayStr;
    return occurrenceOnOrAfter(anchor, cfg.cycle, cfg.every, todayStr) === todayStr;
}

/** 下一次提醒日（用于「下次提醒」文案） */
function reminderNext(raw, todayStr) {
    const cfg = reminderConfig(raw);
    if (!cfg.on) {
        return '';
    }
    if (cfg.startDate && todayStr < cfg.startDate) {
        return cfg.startDate;
    }
    if (cfg.endDate && todayStr > cfg.endDate) {
        return '';
    }
    const anchor = cfg.startDate || todayStr;
    if (reminderHit(raw, todayStr)) {
        return todayStr;
    }
    const next = occurrenceOnOrAfter(anchor, cfg.cycle, cfg.every, todayStr);
    if (cfg.endDate && next > cfg.endDate) {
        return '';
    }
    return next;
}

function reminderSummary(raw) {
    const cfg = reminderConfig(raw);
    if (!cfg.on) {
        return '未开启';
    }
    const parts = [cycleText(cfg.cycle, cfg.every), cfg.time];
    if (cfg.startDate && cfg.endDate) {
        parts.push(dateUtil.dayLabel(cfg.startDate) + '–' + dateUtil.dayLabel(cfg.endDate));
    } else if (cfg.startDate) {
        parts.push(dateUtil.dayLabel(cfg.startDate) + ' 起');
    } else if (cfg.endDate) {
        parts.push('到 ' + dateUtil.dayLabel(cfg.endDate));
    }
    return parts.join(' · ');
}

/* ==========================================================================
   周期账单：水电物业按周期该交；房租是一次性预付，按天摊
   ========================================================================== */

/**
 * 下次该交的日期。
 * 从首次交费日往后走，跳过「已标记交过」的那些期；
 * 不按今天裁剪 —— 上期没交就得如实显示逾期，不能悄悄跳到下个月。
 */
function billNextDue(bill) {
    if (!bill || !bill.anchor) {
        return '';
    }
    let due = bill.anchor;
    if (bill.endDate && due > bill.endDate) {
        return '';
    }
    let guard = 0;
    while (bill.lastPaidDate && bill.lastPaidDate >= due && guard < 60) {
        due = nextOccurrenceAfter(bill.anchor, bill.cycle, bill.every, due);
        guard += 1;
        if (!due) {
            return '';
        }
        if (bill.endDate && due > bill.endDate) {
            return '';
        }
    }
    return due;
}

/**
 * 账单状态。
 * overdue = 过了日子还没交，due = 就是今天，soon = 三天内，ok = 还早，ended = 周期已结束
 */
function billStatus(bill, todayStr) {
    if (bill.mode === 'upfront') {
        if (!bill.endDate) {
            return { key: 'ok', text: '长期', days: 0, nextDate: '' };
        }
        if (todayStr > bill.endDate) {
            return { key: 'overdue', text: '已到期', days: 0, nextDate: bill.endDate };
        }
        const left = dateUtil.dayCount(todayStr, bill.endDate) - 1;
        if (left <= 15) {
            return { key: 'soon', text: '还剩 ' + left + ' 天', days: left, nextDate: bill.endDate };
        }
        return { key: 'ok', text: '租期内', days: left, nextDate: bill.endDate };
    }
    const due = billNextDue(bill);
    if (!due) {
        return { key: 'ended', text: '已结束', days: 0, nextDate: '' };
    }
    if (due < todayStr) {
        return { key: 'overdue', text: '过了 ' + (dateUtil.dayCount(due, todayStr) - 1) + ' 天', days: 0, nextDate: due };
    }
    if (due === todayStr) {
        return { key: 'due', text: '今天该交', days: 0, nextDate: due };
    }
    const left = dateUtil.dayCount(todayStr, due) - 1;
    return { key: left <= 3 ? 'soon' : 'ok', text: left + ' 天后', days: left, nextDate: due };
}

/** 两段日期的重叠天数（含首尾） */
function overlapDays(aStart, aEnd, bStart, bEnd) {
    const start = aStart > bStart ? aStart : bStart;
    const end = aEnd < bEnd ? aEnd : bEnd;
    if (!start || !end || end < start) {
        return 0;
    }
    return dateUtil.dayCount(start, end);
}

/**
 * 一次性预付的日均。
 * 房租 12000 元租 365 天 = 32.88 元/天，用这个把一大笔摊到每天的成本里。
 */
function upfrontInfo(bill) {
    const total = Number(bill.amountCents) || 0;
    const days = dateUtil.dayCount(bill.startDate, bill.endDate);
    if (!days || total <= 0) {
        return { days: 0, dailyCents: 0, dailyText: '0.00', totalText: money.format(total), monthCents: 0, monthText: '0.00' };
    }
    const dailyCents = total / days;
    return {
        days: days,
        dailyCents: dailyCents,
        dailyText: money.format(Math.round(dailyCents)),
        totalText: money.format(total),
        monthCents: Math.round(dailyCents * 30),
        monthText: money.format(Math.round(dailyCents * 30)),
    };
}

/** 某个自然月内，这段租期实际覆盖多少天、摊到多少钱 */
function upfrontMonthShare(bill, monthKey) {
    if (!monthKey) {
        return { days: 0, cents: 0, text: '0.00' };
    }
    const info = upfrontInfo(bill);
    const monthStart = monthKey + '-01';
    const nextMonth = dateUtil.addMonths(monthStart, 1);
    const monthEnd = dateUtil.addDays(nextMonth, -1);
    const days = overlapDays(bill.startDate || '', bill.endDate || '', monthStart, monthEnd);
    const cents = Math.round((info.dailyCents || 0) * days);
    return { days: days, cents: cents, text: money.format(cents) };
}

/* ==========================================================================
   驻场补贴自动补记
   ========================================================================== */

/**
 * 补记计划：哪些日期还缺补贴记录。纯函数，好测。
 *
 * placeHint 是定位到的城市：自动补贴最怕「这笔钱记到哪了」说不清，
 * 所以手填的驻场地点优先，没填就用手机当前定位的城市兜底。
 */
function autoSubsidyPlan(legs, settings, todayStr, placeHint) {
    const cfg = (settings && settings.autoSubsidy) || {};
    const perDay = Number(settings && settings.subsidyPerDayCents) || 0;
    const empty = { valid: false, reason: '', items: [], days: 0, from: '', to: '', capped: false, place: '', skippedHolidays: [] };
    if (!cfg.on) {
        empty.reason = 'off';
        return empty;
    }
    const place = String(cfg.place || placeHint || '').trim();
    if (!place) {
        empty.reason = 'no-place';
        return empty;
    }
    if (perDay <= 0) {
        empty.reason = 'no-amount';
        return empty;
    }
    const origin = cfg.startDate || todayStr;
    const stop = cfg.endDate && cfg.endDate < todayStr ? cfg.endDate : todayStr;
    if (!origin || !stop || stop < origin) {
        empty.reason = 'no-range';
        return empty;
    }

    // 上限是从「结束那天」往前数的：开始日期可能填在几个月前，
    // 从它往后数 92 天，窗口就永远卡在那一段，今天这笔反而补不进来。
    const capped = dateUtil.dayCount(origin, stop) > MAX_BACKFILL_DAYS;
    const start = capped ? dateUtil.addDays(stop, -(MAX_BACKFILL_DAYS - 1)) : origin;

    // 已有的补贴记录、被手动删掉的日期，都不再补
    // 一笔补贴可能顶好几天（手记时天数填 4），它占的每一天都算已记，否则会补成双份
    const covered = {};
    legs.forEach(function (leg) {
        if (leg.category !== 'subsidy' || !leg.date) {
            return;
        }
        const span = Math.max(1, Number(leg.days) || 1);
        for (let i = 0; i < span; i += 1) {
            covered[i === 0 ? leg.date : dateUtil.addDays(leg.date, i)] = true;
        }
    });
    (cfg.skipDates || []).forEach(function (day) {
        if (day) {
            covered[day] = true;
        }
    });

    const days = dateUtil.eachDay(start, stop, MAX_BACKFILL_DAYS);
    // 法定节假日默认不补：人在家过节，这笔钱不该记
    const skipHolidays = cfg.skipHolidays !== false;
    const stamp = Date.now();
    const items = [];
    const skippedHolidays = [];
    days.forEach(function (day, index) {
        if (covered[day]) {
            return;
        }
        if (skipHolidays && holidays.isHoliday(day)) {
            skippedHolidays.push({ day: day, name: holidays.holidayName(day) });
            return;
        }
        items.push({
            id: 'l_auto_' + day.replace(/-/g, ''),
            date: day,
            category: 'subsidy',
            amountCents: perDay,
            days: 1,
            perDayCents: perDay,
            city: place,
            note: '驻场补贴（自动）',
            auto: true,
            autoKey: 'subsidy@' + day,
            photoCount: 0,
            createdAt: stamp + index,
            updatedAt: stamp + index,
        });
    });

    return {
        valid: true,
        reason: '',
        place: place,
        perDayCents: perDay,
        items: items,
        days: dateUtil.dayCount(start, stop),
        skippedHolidays: skippedHolidays,
        from: start,
        to: stop,
        capped: capped,
    };
}

/** 定位到的城市，拿不到就空字符串（不联网，只读本地缓存） */
function geoPlaceHint() {
    try {
        return require('./geo').cachedCity();
    } catch (err) {
        return '';
    }
}

/** 把计划落库，返回这次补了几笔 */
function syncAutoSubsidy(store, todayStr) {
    const settings = store.getSettings();
    const legs = store.legStore.list().data;
    const plan = autoSubsidyPlan(legs, settings, todayStr, geoPlaceHint());
    if (!plan.items.length) {
        return { added: 0, plan: plan, error: null };
    }
    const result = store.legStore.appendAll(plan.items);
    return { added: result.error ? 0 : plan.items.length, plan: plan, error: result.error };
}

module.exports = {
    CYCLES,
    MAX_BACKFILL_DAYS,
    cycleName,
    cycleText,
    advance,
    occurrenceOnOrAfter,
    nextOccurrenceAfter,
    reminderConfig,
    reminderHit,
    reminderNext,
    reminderSummary,
    billNextDue,
    billStatus,
    overlapDays,
    upfrontInfo,
    upfrontMonthShare,
    autoSubsidyPlan,
    syncAutoSubsidy,
};
