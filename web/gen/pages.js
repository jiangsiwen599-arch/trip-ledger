/* 由 tools/build_web.js 生成，请勿直接编辑 */
(function () {
  var defs = {};
  var cache = {};
  function req(id) {
    if (cache[id]) { return cache[id].exports; }
    var m = { exports: {} };
    cache[id] = m;
    var fn = defs[id];
    if (!fn) { throw new Error("模块未打包: " + id); }
    fn(m, m.exports, req);
    return m.exports;
  }
  defs["app"] = function (module, exports, require) {
try {
    require("@tencent-ai/workbuddy-analytics").init({ applicationId: '__WORKBUDDY_APPLICATION_ID__' });
} catch (_) {}

App({
    globalData: {
        appName: '差旅流水单',
    },

    onLaunch() {
        // 首次启动时生成一次默认补贴标准，避免记补贴时无档可选
        const store = require("utils/store");
        const settings = store.getSettings();

        // 续排系统通知：有起止日期或间隔 > 1 天的配置只预排 60 天，
        // 每次打开 App 顺手续上，避免长期不打开导致提醒断档。
        // ask=true 只在「还没决定过」时才会真弹一次权限框，
        // 已经授权或已拒绝都不会重复打扰。
        const notify = require("utils/notify");
        notify.sync(settings.reminder, { ask: true });
    },
});

  };
  defs["utils/notify"] = function (module, exports, require) {
/**
 * 系统通知（iOS 本地通知）
 *
 * 只负责「把记账提醒排进系统通知中心」，不依赖服务器：
 * 用的是 UNUserNotificationCenter，由系统按时触发，App 没开也会响。
 *
 * 三种运行环境都要能安全加载：
 *   - 小程序：没有 window，直接降级（返回 unsupported）
 *   - 普通浏览器：没有 Capacitor，降级
 *   - iOS 壳：走 Capacitor 插件 LocalNotifications
 */

const ID_BASE = 9000; // 9000 预留给测试通知，9001+ 给正式排期
const ID_MAX = 9100;
const MAX_SCHEDULES = 60; // iOS 单 App 上限 64 条，留出余量
const HORIZON_DAYS = 60; // 有起止日期时，只预排未来 60 天，之后靠打开 App 续上

const TITLE = '记账提醒';
const BODY = '今天的账还没记，顺手补一笔吧。';

/* ---------------- 日期工具（不依赖 date.js，方便单测） ---------------- */

function dayStart(input) {
    const d = input instanceof Date ? input : new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(input, n) {
    const d = dayStart(input);
    d.setDate(d.getDate() + n);
    return d;
}

function addMonths(input, n) {
    const d = dayStart(input);
    const year = d.getFullYear();
    const month = d.getMonth() + n;
    const day = d.getDate();
    const target = new Date(year, month, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(day, last));
    return target;
}

function parseDay(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
    if (!m) {
        return null;
    }
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isNaN(d.getTime()) ? null : d;
}

function parseTime(text) {
    const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(text || ''));
    if (!m) {
        return { hour: 20, minute: 0 };
    }
    let hour = Number(m[1]);
    let minute = Number(m[2]);
    if (!(hour >= 0 && hour <= 23)) {
        hour = 20;
    }
    if (!(minute >= 0 && minute <= 59)) {
        minute = 0;
    }
    return { hour: hour, minute: minute };
}

/* ---------------- 排期计算（纯函数，可自测） ---------------- */

/**
 * 从 base 起，下一个符合「每周几 / 每月几号 / 每天」的日历时刻。
 * iOS 的重复触发器会在下一个匹配点触发，所以只要这个时刻不早于
 * 用户设的开始日期，就可以放心用一条重复通知，不必预排。
 */
function nextCalendarMatch(cycle, anchor, time, base) {
    const at = function (d) {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), time.hour, time.minute, 0, 0);
    };
    const start = dayStart(base);

    if (cycle === 'day') {
        const today = at(start);
        if (today.getTime() > base.getTime()) {
            return today;
        }
        return at(addDays(start, 1));
    }

    if (cycle === 'week') {
        const target = anchor.getDay();
        for (let i = 0; i < 8; i += 1) {
            const cand = at(addDays(start, i));
            if (cand.getDay() === target && cand.getTime() > base.getTime()) {
                return cand;
            }
        }
        return null;
    }

    const targetDay = anchor.getDate();
    let month = new Date(start.getFullYear(), start.getMonth(), 1);
    for (let i = 0; i < 14; i += 1) {
        const year = month.getFullYear();
        const mon = month.getMonth();
        const last = new Date(year, mon + 1, 0).getDate();
        if (targetDay <= last) {
            const cand = new Date(year, mon, targetDay, time.hour, time.minute, 0, 0);
            if (cand.getTime() > base.getTime()) {
                return cand;
            }
        }
        month = new Date(year, mon + 1, 1);
    }
    return null;
}

/**
 * 把提醒配置翻译成系统通知的排期。
 *
 * 返回值：
 *   mode = 'none'       未开启
 *   mode = 'repeating'  一条重复触发，永久有效（每天 / 每周 / 每月）
 *   mode = 'dated'      预排若干具体时间点（间隔 > 1 天、有结束日期、或开始日在未来）
 *
 * item 形态：
 *   { on: {hour, minute, weekday?, day?} }   → repeats: true
 *   { at: Date }                             → 一次性
 */
function buildPlans(reminder, now) {
    const cfg = reminder || {};
    const base = now instanceof Date ? now : new Date();

    if (!cfg.on) {
        return { mode: 'none', cycle: 'day', every: 1, items: [] };
    }

    const time = parseTime(cfg.time);
    const cycle = cfg.cycle === 'week' || cfg.cycle === 'month' ? cfg.cycle : 'day';
    const every = Math.max(1, Math.min(60, Number(cfg.every) || 1));
    const startDay = parseDay(cfg.startDate);
    const endDay = parseDay(cfg.endDate);

    // 周几 / 几号 需要一个锚点：有开始日期就按它，否则按今天
    const anchor = startDay || dayStart(base);

    // 重复触发好用的情况：间隔 1、没有结束日期，
    // 并且「下一个日历匹配点」不早于开始日期（否则会在开始日之前就响）。
    let repeatingSafe = every === 1 && !endDay;
    if (repeatingSafe && startDay) {
        const next = nextCalendarMatch(cycle, anchor, time, base);
        repeatingSafe = !!next && next.getTime() >= startDay.getTime();
    }

    if (repeatingSafe) {
        const on = { hour: time.hour, minute: time.minute };
        if (cycle === 'week') {
            on.weekday = anchor.getDay() + 1; // iOS: 1=周日 … 7=周六
        }
        if (cycle === 'month') {
            on.day = anchor.getDate();
        }
        return { mode: 'repeating', cycle: cycle, every: every, items: [{ on: on }] };
    }

    // 需要预排：从锚点往后走，只保留「晚于现在」且「不越过结束日期」的时间点
    const horizon = addDays(base, HORIZON_DAYS);
    const limit = endDay && endDay < horizon ? endDay : horizon;
    const today = dayStart(base);

    const items = [];
    let cursor = anchor;
    let guard = 0;

    while (cursor <= limit && guard < 800) {
        guard += 1;
        if (cursor >= today) {
            const at = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), time.hour, time.minute, 0, 0);
            if (at.getTime() > base.getTime()) {
                items.push({ at: at });
            }
        }
        if (cycle === 'day') {
            cursor = addDays(cursor, every);
        } else if (cycle === 'week') {
            cursor = addDays(cursor, 7 * every);
        } else {
            cursor = addMonths(cursor, every);
        }
        if (items.length >= MAX_SCHEDULES) {
            break;
        }
    }

    return { mode: 'dated', cycle: cycle, every: every, items: items.slice(0, MAX_SCHEDULES) };
}

/* ---------------- 插件桥 ---------------- */

function isNative() {
    if (typeof window === 'undefined') {
        return false;
    }
    const cap = window.Capacitor;
    if (!cap) {
        return false;
    }
    if (typeof cap.isNativePlatform === 'function') {
        return !!cap.isNativePlatform();
    }
    if (typeof cap.getPlatform === 'function') {
        return cap.getPlatform() !== 'web';
    }
    return false;
}

function bridge() {
    if (!isNative()) {
        return null;
    }
    const cap = window.Capacitor;

    // 官方推荐 registerPlugin；纯浏览器里它也会返回一个对象，
    // 所以前面先用 isNative 拦住，避免网页版被误判为「支持」。
    if (typeof cap.registerPlugin === 'function') {
        const plugin = cap.registerPlugin('LocalNotifications');
        if (plugin) {
            return plugin;
        }
    }
    if (cap.Plugins && cap.Plugins.LocalNotifications) {
        return cap.Plugins.LocalNotifications;
    }
    return null;
}

function supported() {
    return !!bridge();
}

function permission() {
    const p = bridge();
    if (!p) {
        return Promise.resolve('unsupported');
    }
    return Promise.resolve()
        .then(function () {
            return p.checkPermissions();
        })
        .then(function (res) {
            return (res && res.display) || 'prompt';
        })
        .catch(function () {
            return 'error';
        });
}

function request() {
    const p = bridge();
    if (!p) {
        return Promise.resolve('unsupported');
    }
    return permission().then(function (state) {
        if (state === 'granted') {
            return 'granted';
        }
        return Promise.resolve()
            .then(function () {
                return p.requestPermissions();
            })
            .then(function (res) {
                return (res && res.display) || 'denied';
            })
            .catch(function () {
                return 'error';
            });
    });
}

function cancelMine() {
    const p = bridge();
    if (!p) {
        return Promise.resolve();
    }
    return Promise.resolve()
        .then(function () {
            return p.getPending();
        })
        .then(function (res) {
            const list = (res && res.notifications) || [];
            const mine = list
                .filter(function (n) {
                    return n.id >= ID_BASE && n.id < ID_MAX;
                })
                .map(function (n) {
                    return { id: n.id };
                });
            if (!mine.length) {
                return null;
            }
            return p.cancel({ notifications: mine });
        })
        .catch(function () {
            return null;
        });
}

/**
 * 让系统通知跟当前设置保持一致。设置页每次改动都调它。
 * options.ask=false 时不弹权限框（用于 App 启动时静默续排）
 */
function sync(reminder, options) {
    const p = bridge();
    if (!p) {
        return Promise.resolve({ ok: false, reason: 'unsupported' });
    }
    const opts = options || {};
    const ask = opts.ask !== false;

    return (ask ? request() : permission()).then(function (state) {
        if (state !== 'granted') {
            return cancelMine().then(function () {
                return { ok: false, reason: state === 'denied' ? 'denied' : 'not-granted', permission: state };
            });
        }
        return cancelMine()
            .then(function () {
                const plan = buildPlans(reminder, new Date());
                if (!plan.items.length) {
                    return { ok: true, count: 0, mode: plan.mode };
                }
                const notifications = plan.items.map(function (item, index) {
                    const one = {
                        id: ID_BASE + index + 1,
                        title: TITLE,
                        body: BODY,
                        sound: 'default',
                        schedule: item.at ? { at: item.at } : { on: item.on, repeats: true },
                    };
                    return one;
                });
                return p.schedule({ notifications: notifications }).then(function () {
                    return { ok: true, count: notifications.length, mode: plan.mode, permission: 'granted' };
                });
            })
            .catch(function (err) {
                return { ok: false, reason: 'schedule-failed', message: String(err && err.message ? err.message : err) };
            });
    });
}


module.exports = {
    supported,
    permission,
    request,
    sync,
    cancelMine,
    buildPlans,
    parseTime,
    ID_BASE,
    ID_MAX,
    MAX_SCHEDULES,
    HORIZON_DAYS,
    TITLE,
};

  };
  defs["utils/store"] = function (module, exports, require) {
const LEGS_KEY = 'ledger.legs.v1';
const REPORTS_KEY = 'ledger.reports.v1';
const SETTINGS_KEY = 'ledger.settings.v1';
const BILLS_KEY = 'ledger.bills.v1';

// color 取 iOS 系统色（Color / System colors），只用来做圆点标识，不铺色块
const CATEGORIES = [
    { key: 'taxi', name: '打车', short: '车', tone: 'teal', color: '#30b0c7', hasRoute: true },
    { key: 'train', name: '火车/高铁', short: '铁', tone: 'blue', color: '#007aff', hasRoute: true },
    { key: 'flight', name: '飞机', short: '飞', tone: 'indigo', color: '#5856d6', hasRoute: true },
    { key: 'hotel', name: '住宿', short: '住', tone: 'violet', color: '#af52de', hasRoute: false },
    { key: 'housing', name: '住房', short: '房', tone: 'brown', color: '#a2845e', hasRoute: false },
    { key: 'meal', name: '餐饮', short: '餐', tone: 'green', color: '#34c759', hasRoute: false },
    { key: 'subsidy', name: '出差补贴', short: '补', tone: 'orange', color: '#ff9500', hasRoute: false },
    { key: 'other', name: '其他', short: '他', tone: 'slate', color: '#8e8e93', hasRoute: false },
];

const DEFAULT_SETTINGS = {
    ownerName: '',
    department: '',
    homeBase: '',
    subsidyPerDayCents: 8000,
    // 驻场补贴：每天到点自动补一笔，省得天天记
    autoSubsidy: {
        on: false,
        place: '',
        startDate: '',
        endDate: '',
        skipDates: [],
        // 法定节假日不补：人在家过节，不该有驻场补贴
        skipHolidays: true,
    },
    // 记账提醒：提醒的是「把账记上」，不是催缴费
    reminder: {
        on: true,
        time: '20:00',
        cycle: 'day',
        every: 1,
        startDate: '',
        endDate: '',
    },
};

const STATUS_MAP = {
    draft: { text: '待提交', tone: 'wait' },
    submitted: { text: '已提交', tone: 'live' },
    settled: { text: '已到账', tone: 'done' },
};

function statusOf(key) {
    return STATUS_MAP[key] || STATUS_MAP.draft;
}

function safeGet(key, fallback) {
    try {
        const value = wx.getStorageSync(key);
        if (value === '' || value === null || typeof value === 'undefined') {
            return fallback;
        }
        return value;
    } catch (err) {
        return fallback;
    }
}

function safeSet(key, value) {
    try {
        wx.setStorageSync(key, value);
        return null;
    } catch (err) {
        return 'CLIENT_EXCEPTION';
    }
}

function genId(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function createLocalStore(storageKey, idPrefix) {
    function read() {
        const raw = safeGet(storageKey, []);
        return Array.isArray(raw) ? raw : [];
    }

    return {
        list() {
            try {
                return { data: read(), error: null };
            } catch (err) {
                return { data: [], error: 'CLIENT_EXCEPTION' };
            }
        },
        getById(id) {
            if (!id) {
                return { data: null, error: 'INVALID_ID' };
            }
            const found = read().filter(function (item) {
                return item.id === id;
            })[0];
            return found ? { data: found, error: null } : { data: null, error: 'NOT_FOUND_OR_FORBIDDEN' };
        },
        create(payload) {
            if (!payload || !payload.id) {
                return { data: null, error: 'INVALID_PAYLOAD' };
            }
            const items = read();
            items.push(payload);
            const error = safeSet(storageKey, items);
            return { data: payload, error: error };
        },
        /** 批量追加：自动补录一次写盘，不要循环 create 把存储读写放大几十倍 */
        appendAll(list) {
            if (!Array.isArray(list) || !list.length) {
                return { data: [], error: null };
            }
            const items = read();
            const known = {};
            items.forEach(function (item) {
                known[item.id] = true;
            });
            const fresh = list.filter(function (item) {
                return item && item.id && !known[item.id];
            });
            if (!fresh.length) {
                return { data: [], error: null };
            }
            const error = safeSet(storageKey, items.concat(fresh));
            return { data: fresh, error: error };
        },
        update(id, payload) {
            if (!id) {
                return { data: null, error: 'INVALID_ID' };
            }
            const items = read();
            let hit = -1;
            for (let i = 0; i < items.length; i += 1) {
                if (items[i].id === id) {
                    hit = i;
                    break;
                }
            }
            if (hit < 0) {
                return { data: null, error: 'NOT_FOUND_OR_FORBIDDEN' };
            }
            const merged = Object.assign({}, items[hit], payload, { id: id });
            items[hit] = merged;
            const error = safeSet(storageKey, items);
            return { data: merged, error: error };
        },
        remove(id) {
            if (!id) {
                return { data: null, error: 'INVALID_ID' };
            }
            const items = read();
            const next = items.filter(function (item) {
                return item.id !== id;
            });
            if (next.length === items.length) {
                return { data: null, error: 'NOT_FOUND_OR_FORBIDDEN' };
            }
            const error = safeSet(storageKey, next);
            return { data: { id: id }, error: error };
        },
        replaceAll(items) {
            const error = safeSet(storageKey, Array.isArray(items) ? items : []);
            return { data: items, error: error };
        },
    };
}

const legStore = createLocalStore(LEGS_KEY, 'l_');
const reportStore = createLocalStore(REPORTS_KEY, 'r_');
const billStore = createLocalStore(BILLS_KEY, 'b_');

/** 嵌套配置要逐层合并，否则新增的默认字段会被老数据整块盖掉 */
function mergeNested(defaultValue, rawValue) {
    const base = JSON.parse(JSON.stringify(defaultValue));
    if (!rawValue || typeof rawValue !== 'object') {
        return base;
    }
    Object.keys(rawValue).forEach(function (key) {
        base[key] = rawValue[key];
    });
    if (defaultValue.skipDates && !Array.isArray(base.skipDates)) {
        base.skipDates = [];
    }
    return base;
}

function getSettings() {
    const raw = safeGet(SETTINGS_KEY, null);
    if (!raw || typeof raw !== 'object') {
        return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    }
    const merged = Object.assign({}, DEFAULT_SETTINGS, raw);
    // 补贴只有一个标准：老版本按档位存数组，迁移时只留第一档的金额
    // 注意要看 raw，不能看 merged —— merged 已经被默认值填过了
    if (!(Number(raw.subsidyPerDayCents) > 0)) {
        const legacy = Array.isArray(raw.subsidyStandards) && raw.subsidyStandards.length
            ? Number(raw.subsidyStandards[0].amountCents)
            : 0;
        merged.subsidyPerDayCents = legacy > 0 ? legacy : DEFAULT_SETTINGS.subsidyPerDayCents;
    }
    delete merged.subsidyStandards;
    merged.autoSubsidy = mergeNested(DEFAULT_SETTINGS.autoSubsidy, raw.autoSubsidy);
    merged.reminder = mergeNested(DEFAULT_SETTINGS.reminder, raw.reminder);
    return merged;
}

function saveSettings(patch) {
    const next = Object.assign({}, getSettings(), patch || {});
    if (patch && patch.autoSubsidy) {
        next.autoSubsidy = Object.assign({}, getSettings().autoSubsidy, patch.autoSubsidy);
    }
    if (patch && patch.reminder) {
        next.reminder = Object.assign({}, getSettings().reminder, patch.reminder);
    }
    const error = safeSet(SETTINGS_KEY, next);
    return { data: next, error: error };
}

function categoryOf(key) {
    for (let i = 0; i < CATEGORIES.length; i += 1) {
        if (CATEGORIES[i].key === key) {
            return CATEGORIES[i];
        }
    }
    return CATEGORIES[CATEGORIES.length - 1];
}

/* ---------- 票据照片：一笔一个 key，避免单 key 1MB 上限被撑爆 ---------- */
const PHOTO_PREFIX = 'ledger.photos.v1.';

function photoKeyOf(legId) {
    return PHOTO_PREFIX + legId;
}

function getPhotos(legId) {
    const raw = safeGet(photoKeyOf(legId), []);
    return Array.isArray(raw) ? raw : [];
}

function savePhotos(legId, list) {
    if (!legId) {
        return { error: 'INVALID_ID' };
    }
    try {
        if (!list || !list.length) {
            wx.removeStorageSync(photoKeyOf(legId));
            return { error: null };
        }
        wx.setStorageSync(photoKeyOf(legId), list);
        return { error: null };
    } catch (err) {
        return { error: 'CLIENT_EXCEPTION' };
    }
}

function exportAll() {
    return {
        app: 'trip-ledger',
        version: 2,
        exportedAt: Date.now(),
        legs: safeGet(LEGS_KEY, []),
        reports: safeGet(REPORTS_KEY, []),
        bills: safeGet(BILLS_KEY, []),
        settings: getSettings(),
    };
}

function importAll(payload) {
    if (!payload || payload.app !== 'trip-ledger' || !Array.isArray(payload.legs)) {
        return { data: null, error: 'INVALID_PAYLOAD' };
    }
    const legsError = safeSet(LEGS_KEY, payload.legs);
    if (legsError) {
        return { data: null, error: legsError };
    }
    if (Array.isArray(payload.reports)) {
        safeSet(REPORTS_KEY, payload.reports);
    }
    if (Array.isArray(payload.bills)) {
        safeSet(BILLS_KEY, payload.bills);
    }
    if (payload.settings && typeof payload.settings === 'object') {
        safeSet(SETTINGS_KEY, payload.settings);
    }
    return { data: { legs: payload.legs.length }, error: null };
}

function clearAll() {
    try {
        wx.removeStorageSync(LEGS_KEY);
        wx.removeStorageSync(REPORTS_KEY);
        wx.removeStorageSync(BILLS_KEY);
        const info = wx.getStorageInfoSync();
        (info.keys || []).forEach(function (key) {
            if (key.indexOf(PHOTO_PREFIX) === 0) {
                wx.removeStorageSync(key);
            }
        });
        return { data: true, error: null };
    } catch (err) {
        return { data: null, error: 'CLIENT_EXCEPTION' };
    }
}

module.exports = {
    CATEGORIES,
    DEFAULT_SETTINGS,
    STATUS_MAP,
    statusOf,
    legStore,
    reportStore,
    billStore,
    getSettings,
    saveSettings,
    categoryOf,
    genId,
    getPhotos,
    savePhotos,
    exportAll,
    importAll,
    clearAll,
};

  };
  defs["pages/settings/settings"] = function (module, exports, require) {
const store = require("utils/store");
const picker = require("utils/picker");
const money = require("utils/money");
const dateUtil = require("utils/date");
const recurring = require("utils/recurring");
const notify = require("utils/notify");
const geo = require("utils/geo");
const exporter = require("utils/exporter");
const exportFile = require("utils/export-file");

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

  };
  defs["utils/export-file"] = function (module, exports, require) {
/**
 * 把文本存成文件并交给用户
 *
 * 三个环境三条路，能成哪个走哪个：
 *   - iOS 壳：Capacitor 的 Filesystem 写进缓存目录，再用 Share 弹系统分享
 *     （存到「文件」、发微信、发邮件都行，比下载靠谱）
 *   - 小程序：写进 USER_DATA_PATH，再转发给聊天窗口
 *   - 浏览器：a[download] 直接下载
 *
 * 全部失败也要给出人话，不能静默。
 */

function native() {
    if (typeof window === 'undefined' || !window.Capacitor) {
        return false;
    }
    const cap = window.Capacitor;
    if (typeof cap.isNativePlatform === 'function') {
        return cap.isNativePlatform();
    }
    return !!cap.Plugins;
}

function plugin(name) {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    if (!cap) {
        return null;
    }
    if (typeof cap.registerPlugin === 'function') {
        const p = cap.registerPlugin(name);
        if (p) {
            return p;
        }
    }
    return (cap.Plugins && cap.Plugins[name]) || null;
}

function saveNative(name, text) {
    const fs = plugin('Filesystem');
    const share = plugin('Share');
    if (!fs || typeof fs.writeFile !== 'function') {
        return Promise.resolve({ ok: false, reason: 'no-filesystem' });
    }
    // 直接按 utf8 写。别再自己转 base64 —— 转一次再让插件解一次，
    // 只要有一边没按约定来，落盘的就是 base64 文本，Excel 打不开。
    return fs
        .writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' })
        .then(function (res) {
            const uri = res && res.uri;
            if (share && typeof share.share === 'function' && uri) {
                return share
                    .share({ title: name, url: uri, dialogTitle: '导出表格' })
                    .then(function () {
                        return { ok: true, method: 'share', message: '已打开系统分享，选「存储到文件」或直接发出去' };
                    })
                    .catch(function (err) {
                        // 用户点取消不算失败
                        const msg = String((err && err.message) || err);
                        if (/cancel/i.test(msg)) {
                            return { ok: false, reason: 'cancelled', message: '已取消' };
                        }
                        return { ok: true, method: 'file', message: '文件已生成：' + uri };
                    });
            }
            return { ok: true, method: 'file', message: '文件已生成：' + uri };
        })
        .catch(function (err) {
            return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
        });
}

function saveMini(name, text) {
    const wxApi = typeof wx !== 'undefined' ? wx : null;
    if (!wxApi || typeof wxApi.getFileSystemManager !== 'function') {
        return Promise.resolve({ ok: false, reason: 'no-fs' });
    }
    try {
        const fs = wxApi.getFileSystemManager();
        const path = wxApi.env.USER_DATA_PATH + '/' + name;
        fs.writeFileSync(path, text, 'utf8');
        if (typeof wxApi.shareFileMessage === 'function') {
            return new Promise(function (resolve) {
                wxApi.shareFileMessage({
                    filePath: path,
                    fileName: name,
                    success: function () {
                        resolve({ ok: true, method: 'share', message: '已转发，去聊天窗口里保存' });
                    },
                    fail: function (err) {
                        const msg = String((err && err.errMsg) || err);
                        if (/cancel/i.test(msg)) {
                            resolve({ ok: false, reason: 'cancelled', message: '已取消' });
                            return;
                        }
                        resolve({ ok: false, reason: 'share-failed', message: msg });
                    },
                });
            });
        }
        return Promise.resolve({ ok: true, method: 'file', message: '文件已生成：' + path });
    } catch (err) {
        return Promise.resolve({ ok: false, reason: 'write-failed', message: String((err && err.message) || err) });
    }
}

function saveBrowser(name, text) {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') {
        return Promise.resolve({ ok: false, reason: 'no-download' });
    }
    try {
        const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 1500);
        return Promise.resolve({ ok: true, method: 'download', message: '已开始下载：' + name });
    } catch (err) {
        return Promise.resolve({ ok: false, reason: 'download-failed', message: String((err && err.message) || err) });
    }
}

/** 统一入口 */
function saveText(name, text) {
    if (native()) {
        return saveNative(name, text);
    }
    if (typeof wx !== 'undefined' && wx && typeof wx.getFileSystemManager === 'function') {
        return saveMini(name, text);
    }
    return saveBrowser(name, text);
}

module.exports = {
    saveText,
};

  };
  defs["utils/exporter"] = function (module, exports, require) {
/**
 * 导出表格（CSV，Excel 直接双击打开）
 *
 * 为什么不写 xlsx：xlsx 是个 zip 包，得引一个几百 KB 的库，
 * 而财务要的就是「能拿去算」。CSV 带 BOM 后 Excel 打开中文不乱码，
 * 金额写成数字（两位小数）能直接求和，比带格式的表格更好用。
 *
 * 纯函数：只负责把数据拼成字符串，存盘/分享在 export-file.js 里做。
 */

const money = require("utils/money");
const dateUtil = require("utils/date");
const paging = require("utils/paging");
const store = require("utils/store");

const BOM = '\ufeff';

/** Excel 里想让它当文本，否则 001、+86 会被吃掉 */
function asText(value) {
    const text = value === null || value === undefined ? '' : String(value);
    if (!text) {
        return '';
    }
    // 等号开头会被当公式
    if (/^[=+\-@]/.test(text)) {
        return "'" + text;
    }
    return text;
}

function cell(value) {
    const text = asText(value);
    if (/[",\r\n]/.test(text)) {
        return '"' + text.replace(/"/g, '""') + '"';
    }
    return text;
}

function yuan(cents) {
    return money.format(Number(cents) || 0);
}

function categoryName(category) {
    const list = (store.CATEGORIES || []).filter(function (item) {
        return item.key === category;
    });
    return list.length ? list[0].name : category;
}

function subjectName(category) {
    const key = paging.subjectKeyOf(category);
    const list = paging.SUBJECTS.filter(function (item) {
        return item.key === key;
    });
    return list.length ? list[0].name.replace(/　/g, '') : '其他';
}

const HEADERS = [
    '日期',
    '星期',
    '类别',
    '财务科目',
    '城市',
    '出发地',
    '金额(元)',
    '天数',
    '单价(元)',
    '备注',
    '发票号',
    '票据(张)',
    '自动生成',
];

/** 一笔记录 → 一行 */
function rowOf(leg) {
    const days = Number(leg.days) || 0;
    const perDay = Number(leg.perDayCents) || 0;
    return [
        leg.date || '',
        leg.date ? dateUtil.weekday(leg.date) : '',
        categoryName(leg.category),
        subjectName(leg.category),
        leg.city || '',
        leg.fromPlace || '',
        yuan(leg.amountCents),
        days ? String(days) : '',
        perDay ? yuan(perDay) : '',
        leg.note || '',
        leg.invoiceNo || '',
        String(leg.photoCount || 0),
        leg.auto ? '是' : '',
    ];
}

/**
 * 明细表。
 * 末尾带一行合计，财务扫一眼能对上；空表也照样给表头，
 * 免得「导出成功但文件是空的」更让人怀疑。
 */
function buildCsv(legs) {
    const list = (legs || []).slice().sort(function (a, b) {
        const da = a.date || '';
        const db = b.date || '';
        if (da !== db) {
            return da < db ? -1 : 1;
        }
        return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
    });

    const lines = [];
    lines.push(HEADERS.map(cell).join(','));

    let total = 0;
    let photoTotal = 0;
    list.forEach(function (leg) {
        total += Number(leg.amountCents) || 0;
        photoTotal += Number(leg.photoCount) || 0;
        lines.push(rowOf(leg).map(cell).join(','));
    });

    lines.push(
        [
            '合计',
            '',
            '',
            '',
            '',
            '',
            yuan(total),
            '',
            '',
            list.length + ' 笔',
            '',
            String(photoTotal),
            '',
        ]
            .map(cell)
            .join(',')
    );

    // \r\n：Excel 对行尾最宽容的写法
    return BOM + lines.join('\r\n') + '\r\n';
}

/** 汇总表：按财务科目小计，交单据时一起给财务更快 */
function buildSummaryCsv(legs) {
    const subjects = paging.subjectSummary(legs || []);
    const total = subjects.reduce(function (sum, item) {
        return sum + item.cents;
    }, 0);
    const lines = [];
    lines.push(['财务科目', '笔数', '金额(元)'].map(cell).join(','));
    subjects.forEach(function (item) {
        lines.push([item.name.replace(/　/g, ''), String(item.count), yuan(item.cents)].map(cell).join(','));
    });
    lines.push(['合计', String((legs || []).length), yuan(total)].map(cell).join(','));
    return BOM + lines.join('\r\n') + '\r\n';
}

/** 文件名：差旅流水-明细-20261206.csv */
function fileName(prefix, stamp) {
    const d = stamp || dateUtil.today();
    return '差旅流水-' + prefix + '-' + String(d).replace(/-/g, '') + '.csv';
}

module.exports = {
    BOM,
    HEADERS,
    cell,
    rowOf,
    buildCsv,
    buildSummaryCsv,
    fileName,
};

  };
  defs["utils/paging"] = function (module, exports, require) {
/**
 * 报销单版式：财务科目小计 + A4 分页。
 *
 * 为什么要分科目：财务不是按「打车/高铁」审的，是按科目审——
 * 城市间交通费、住宿费、市内交通费、伙食补助费、其他。
 * 一张单子只有一行总数，财务得自己拿计算器重算一遍，那就等于没做。
 *
 * 为什么要分页：60 笔记录画一张 4000px 的长图，存相册再打印会糊、
 * 也会被 A4 截断。一页 A4 比例（1080 × 1528，即 210:297）装得下的行数是有限的。
 */

const money = require("utils/money");

// 画布按 A4 300dpi 取整：1080 × (297/210) ≈ 1528
const PAGE_W = 1080;
const PAGE_H = 1528;

const ROW_H = 54;
const HEAD_H = 56;
const TABLE_TOP = 300;

// 中间页能放的行数（表头之后到页脚）
const MID_ROWS = 19;
// 末页行数上限：底下还要塞合计、分项小计、附件说明、三个签字位
const LAST_ROWS = 13;

/** 财务科目。餐饮不算伙食补助（那是补贴），归到「其他」里更稳妥 */
const SUBJECTS = [
    { key: 'transport', name: '城市间交通费', cats: ['train', 'flight'] },
    { key: 'hotel', name: '住宿费', cats: ['hotel', 'housing'] },
    { key: 'city', name: '市内交通费', cats: ['taxi'] },
    { key: 'meal', name: '伙食补助费', cats: ['subsidy'] },
    { key: 'other', name: '其　他', cats: ['meal', 'other'] },
];

/** 类别 → 科目；没登记的类别兜到「其他」，宁可归错也不能漏计 */
function subjectKeyOf(category) {
    for (let i = 0; i < SUBJECTS.length; i += 1) {
        if (SUBJECTS[i].cats.indexOf(category) >= 0) {
            return SUBJECTS[i].key;
        }
    }
    return 'other';
}

/**
 * 按科目汇总。
 * 零金额的科目也返回（empty: true），财务能确认「确实没有这一项」，
 * 比直接不显示更让人放心。
 */
function subjectSummary(legs) {
    const bucket = {};
    SUBJECTS.forEach(function (subject) {
        bucket[subject.key] = { cents: 0, count: 0 };
    });
    (legs || []).forEach(function (leg) {
        const key = subjectKeyOf(leg.category);
        bucket[key].cents += Number(leg.amountCents) || 0;
        bucket[key].count += 1;
    });
    return SUBJECTS.map(function (subject) {
        const item = bucket[subject.key];
        return {
            key: subject.key,
            name: subject.name,
            cents: item.cents,
            count: item.count,
            amountText: money.format(item.cents),
            empty: item.cents === 0,
        };
    });
}

/**
 * 每页放几行。
 * 末页至少要装 LAST_ROWS 行，否则合计区会被挤掉；
 * 顺手避免出现「第 1 页 1 行、第 2 页 13 行」这种难看的切法。
 */
function pageSizes(total) {
    const n = Math.max(0, Math.floor(Number(total) || 0));
    if (n === 0) {
        return [];
    }
    if (n <= LAST_ROWS) {
        return [n];
    }
    const sizes = [];
    let rest = n;
    while (rest > LAST_ROWS) {
        let take = Math.min(MID_ROWS, rest - LAST_ROWS);
        if (take < 5) {
            take = Math.min(5, rest - 1);
        }
        sizes.push(take);
        rest -= take;
    }
    if (rest > 0) {
        sizes.push(rest);
    }
    return sizes;
}

function chunkRows(rows, sizes) {
    const out = [];
    let cursor = 0;
    (sizes || []).forEach(function (size) {
        out.push((rows || []).slice(cursor, cursor + size));
        cursor += size;
    });
    return out;
}

/** 算整张单据的页结构，report 页只负责画 */
function buildPages(rows, totalCents) {
    const sizes = pageSizes((rows || []).length);
    const chunks = chunkRows(rows, sizes);
    const total = chunks.length;
    return chunks.map(function (chunk, index) {
        return {
            rows: chunk,
            index: index,
            total: total,
            isLast: index === total - 1,
            isFirst: index === 0,
            height: PAGE_H,
            // 上一页带过来的行数，给「续上页」提示用
            offset: chunk.length && index > 0 ? sizes.slice(0, index).reduce(function (a, b) { return a + b; }, 0) : 0,
        };
    });
}

module.exports = {
    PAGE_W,
    PAGE_H,
    ROW_H,
    HEAD_H,
    TABLE_TOP,
    MID_ROWS,
    LAST_ROWS,
    SUBJECTS,
    subjectKeyOf,
    subjectSummary,
    pageSizes,
    chunkRows,
    buildPages,
};

  };
  defs["utils/money"] = function (module, exports, require) {
const DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const SMALL_UNITS = ['', '拾', '佰', '仟'];
const BIG_UNITS = ['', '万', '亿', '万亿'];

function sectionToChinese(section) {
    let str = '';
    let pendingZero = false;
    const len = section.length;
    for (let i = 0; i < len; i += 1) {
        const digit = Number(section.charAt(i));
        const unit = SMALL_UNITS[len - 1 - i];
        if (digit === 0) {
            pendingZero = true;
        } else {
            if (pendingZero && str !== '') {
                str += '零';
            }
            str += DIGITS[digit] + unit;
            pendingZero = false;
        }
    }
    return str;
}

function integerToChinese(value) {
    if (value === 0) {
        return '零';
    }
    const text = String(value);
    const sections = [];
    for (let end = text.length; end > 0; end -= 4) {
        const start = Math.max(0, end - 4);
        sections.unshift(text.slice(start, end));
    }
    let result = '';
    for (let i = 0; i < sections.length; i += 1) {
        const bigIndex = sections.length - 1 - i;
        const part = sectionToChinese(sections[i]);
        if (part === '') {
            if (result !== '' ) {
                result += '零';
            }
        } else {
            if (result !== '' && part.length < 4 && result.charAt(result.length - 1) !== '零') {
                result += '零';
            }
            result += part + BIG_UNITS[bigIndex];
        }
    }
    return result.replace(/零+$/, '') || '零';
}

/**
 * 金额（分）转人民币大写
 * @param {number} cents 以分为单位的整数
 */
function toChinese(cents) {
    const value = Math.round(Number(cents) || 0);
    if (value === 0) {
        return '零元整';
    }
    const negative = value < 0;
    const abs = Math.abs(value);
    const yuan = Math.floor(abs / 100);
    const jiao = Math.floor((abs % 100) / 10);
    const fen = abs % 10;

    let text = '';
    if (yuan > 0) {
        text += integerToChinese(yuan) + '元';
    }
    if (jiao === 0 && fen === 0) {
        text += '整';
        return (negative ? '负' : '') + text;
    }
    if (jiao > 0) {
        text += DIGITS[jiao] + '角';
    } else if (yuan > 0) {
        text += '零';
    }
    if (fen > 0) {
        text += DIGITS[fen] + '分';
    }
    return (negative ? '负' : '') + text;
}

/** 分 -> 数字字符串，用于输入框 */
function centsToInput(cents) {
    const value = Math.round(Number(cents) || 0);
    if (value % 100 === 0) {
        return String(value / 100);
    }
    return (value / 100).toFixed(2);
}

/** 用户输入的元 -> 分 */
function inputToCents(input) {
    const text = String(input === null || input === undefined ? '' : input).trim();
    if (text === '') {
        return 0;
    }
    const parsed = Number(text.replace(/[^\d.\-]/g, ''));
    if (isNaN(parsed)) {
        return 0;
    }
    return Math.round(parsed * 100);
}

/** 分 -> 显示文本，浮点安全 */
function format(cents) {
    const value = Math.round(Number(cents) || 0);
    const negative = value < 0;
    const abs = Math.abs(value);
    const yuan = Math.floor(abs / 100);
    const rest = abs % 100;
    let yuanText = String(yuan);
    yuanText = yuanText.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const decimals = rest === 0 ? '00' : (rest < 10 ? '0' + rest : String(rest));
    return (negative ? '-' : '') + yuanText + '.' + decimals;
}

module.exports = {
    toChinese,
    format,
    centsToInput,
    inputToCents,
};

  };
  defs["utils/date"] = function (module, exports, require) {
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

  };
  defs["utils/geo"] = function (module, exports, require) {
/**
 * 定位取城市
 *
 * 为什么要这个：驻场补贴是按天记的，一天一笔，月底对着单据算账时
 * 必须能看出「这一笔是在哪个城市」，否则同一天两地跑就分不清了。
 * 手填城市容易漏、也容易填错，所以让手机自己定位。
 *
 * 三种运行环境：
 *   - iOS 壳：走 Capacitor 的 Geolocation 插件（原生 CoreLocation，精度好）
 *   - 浏览器 / WKWebView：退回 navigator.geolocation
 *   - 小程序：走 wx.getLocation（没在小程序后台声明权限时会失败，失败就降级）
 *
 * 逆地理（经纬度 → 城市名）走 OpenStreetMap 的 Nominatim，免 key。
 * 它有个「每秒最多 1 次」的礼貌要求，所以结果一律缓存 12 小时，
 * 同城不重复请求；请求失败也不报错，只是没有城市可用。
 */

const CACHE_KEY = 'geo_city_cache';
const CACHE_TTL = 12 * 60 * 60 * 1000; // 12 小时
const LOCATE_TIMEOUT = 12000;
const REVERSE_TIMEOUT = 6000;

/** 内存里也留一份，业务代码要能同步拿到（自动补贴是同步算的） */
let memory = null;

function storage() {
    if (typeof wx !== 'undefined' && wx && typeof wx.getStorageSync === 'function') {
        return wx;
    }
    return null;
}

function readCache() {
    if (memory) {
        return memory;
    }
    const s = storage();
    if (!s) {
        return null;
    }
    try {
        const raw = s.getStorageSync(CACHE_KEY);
        if (raw && raw.city) {
            memory = raw;
            return raw;
        }
    } catch (err) {
        // 存储坏了就当没有，不影响记账
    }
    return null;
}

function writeCache(entry) {
    memory = entry;
    const s = storage();
    if (!s) {
        return;
    }
    try {
        s.setStorageSync(CACHE_KEY, entry);
    } catch (err) {
        // 写不进去就只在内存里有效，下次再定位
    }
}

/** 缓存是否还新鲜 */
function fresh(entry, now) {
    if (!entry || !entry.city || !entry.at) {
        return false;
    }
    return (now || Date.now()) - entry.at < CACHE_TTL;
}

/** 同步取上次定位到的城市，没有就空字符串 */
function cachedCity() {
    const entry = readCache();
    return entry && entry.city ? entry.city : '';
}

/** 缓存的城市是否还能信（过期的也返回，但标记 stale） */
function cachedInfo() {
    const entry = readCache();
    if (!entry || !entry.city) {
        return null;
    }
    return {
        city: entry.city,
        at: entry.at,
        stale: !fresh(entry),
    };
}

/* ---------------- 拿经纬度 ---------------- */

function capacitorGeo() {
    if (typeof window === 'undefined' || !window.Capacitor) {
        return null;
    }
    const cap = window.Capacitor;
    if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) {
        return null;
    }
    if (typeof cap.registerPlugin === 'function') {
        const plugin = cap.registerPlugin('Geolocation');
        if (plugin) {
            return plugin;
        }
    }
    if (cap.Plugins && cap.Plugins.Geolocation) {
        return cap.Plugins.Geolocation;
    }
    return null;
}

function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
        let done = false;
        const timer = setTimeout(function () {
            if (!done) {
                done = true;
                reject(new Error('timeout'));
            }
        }, ms);
        Promise.resolve(promise).then(
            function (value) {
                if (!done) {
                    done = true;
                    clearTimeout(timer);
                    resolve(value);
                }
            },
            function (err) {
                if (!done) {
                    done = true;
                    clearTimeout(timer);
                    reject(err);
                }
            }
        );
    });
}

/** 经纬度。失败一律 reject，调用方决定怎么降级 */
function coords() {
    const plugin = capacitorGeo();
    if (plugin && typeof plugin.getCurrentPosition === 'function') {
        return withTimeout(
            Promise.resolve()
                .then(function () {
                    return plugin.requestPermissions ? plugin.requestPermissions() : null;
                })
                .then(function (perm) {
                    // 用户明确拒绝就别再等了
                    if (perm && perm.location === 'denied') {
                        throw new Error('denied');
                    }
                    return plugin.getCurrentPosition({ enableHighAccuracy: false, timeout: LOCATE_TIMEOUT });
                })
                .then(function (pos) {
                    const c = pos && pos.coords;
                    if (!c) {
                        throw new Error('no-coords');
                    }
                    return { lat: c.latitude, lon: c.longitude };
                }),
            LOCATE_TIMEOUT + 1000
        );
    }

    // 小程序
    if (typeof wx !== 'undefined' && wx && typeof wx.getLocation === 'function') {
        return withTimeout(
            new Promise(function (resolve, reject) {
                wx.getLocation({
                    type: 'wgs84',
                    success: function (res) {
                        resolve({ lat: res.latitude, lon: res.longitude });
                    },
                    fail: function (err) {
                        reject(new Error((err && err.errMsg) || 'wx-get-location-failed'));
                    },
                });
            }),
            LOCATE_TIMEOUT
        );
    }

    // 浏览器 / WKWebView
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
        return withTimeout(
            new Promise(function (resolve, reject) {
                navigator.geolocation.getCurrentPosition(
                    function (pos) {
                        resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude });
                    },
                    function (err) {
                        reject(new Error((err && err.message) || 'geolocation-failed'));
                    },
                    { timeout: LOCATE_TIMEOUT, maximumAge: 60000, enableHighAccuracy: false }
                );
            }),
            LOCATE_TIMEOUT + 1000
        );
    }

    return Promise.reject(new Error('unsupported'));
}

/* ---------------- 经纬度 → 城市 ---------------- */

/**
 * 从 Nominatim 的返回里挑城市名。
 *
 * 坑：中国的「市」在 OSM 里常常拆成市辖区——渭南会返回 city=临渭区。
 * 所以不能直接用 address.city，要先去 display_name 里找第一个以「市」结尾的段。
 */
function pickCity(address, displayName) {
    const parts = String(displayName || '')
        .split(',')
        .map(function (part) {
            return part.trim();
        })
        .filter(Boolean);

    // 「渭南市」→ 渭南
    const strip = function (name) {
        return String(name).replace(/(市|地区|自治州|盟)$/, '').trim();
    };

    for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        if (/^(.{2,12})(市|地区|自治州|盟)$/.test(part)) {
            const name = strip(part);
            // 省直辖的「XX地区」去掉后缀也就够用了
            if (name && name !== '中国') {
                return name;
            }
        }
    }

    const a = address || {};
    const order = ['city', 'town', 'municipality', 'county', 'state_district', 'state'];
    for (let i = 0; i < order.length; i += 1) {
        const value = a[order[i]];
        if (value) {
            const name = strip(value);
            if (name && name !== '中国') {
                return name;
            }
        }
    }
    return '';
}

/** 逆地理。返回 { city, raw }，失败 reject */
function reverse(lat, lon) {
    if (typeof fetch !== 'function') {
        return Promise.reject(new Error('no-fetch'));
    }
    const url =
        'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&addressdetails=1&accept-language=zh-CN' +
        '&lat=' + encodeURIComponent(lat) +
        '&lon=' + encodeURIComponent(lon);
    return withTimeout(
        fetch(url, { method: 'GET', headers: { Accept: 'application/json' } }).then(function (res) {
            if (!res.ok) {
                throw new Error('http-' + res.status);
            }
            return res.json();
        }),
        REVERSE_TIMEOUT
    ).then(function (json) {
        const city = pickCity(json && json.address, json && json.display_name);
        if (!city) {
            throw new Error('no-city');
        }
        return { city: city, raw: json };
    });
}

/**
 * 定位一次并把城市缓存起来。
 * 返回 { ok, city, source, reason }
 *   source: 'cache' 直接用了缓存 / 'gps' 现定位
 */
function locate(options) {
    const opts = options || {};
    const now = Date.now();
    const cached = readCache();
    if (!opts.force && fresh(cached, now)) {
        return Promise.resolve({ ok: true, city: cached.city, source: 'cache', at: cached.at });
    }

    return coords()
        .then(function (pos) {
            return reverse(pos.lat, pos.lon).then(function (result) {
                const entry = {
                    city: result.city,
                    lat: pos.lat,
                    lon: pos.lon,
                    at: Date.now(),
                };
                writeCache(entry);
                return { ok: true, city: entry.city, source: 'gps', at: entry.at };
            });
        })
        .catch(function (err) {
            const reason = String((err && err.message) || err);
            // 定位/查城市失败时，过期缓存也比空着强
            if (cached && cached.city) {
                return { ok: true, city: cached.city, source: 'stale', at: cached.at, reason: reason };
            }
            return { ok: false, city: '', source: 'none', reason: reason };
        });
}

/** 把定位到的城市直接写进设置里的驻场地点（用户没手填过才写） */
function applyToSettings() {
    return locate({ force: true }).then(function (res) {
        if (!res.ok || !res.city) {
            return res;
        }
        return res;
    });
}

module.exports = {
    CACHE_KEY,
    CACHE_TTL,
    cachedCity,
    cachedInfo,
    pickCity,
    coords,
    reverse,
    locate,
    applyToSettings,
};

  };
  defs["utils/recurring"] = function (module, exports, require) {
const dateUtil = require("utils/date");
const money = require("utils/money");
const holidays = require("utils/holidays");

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
    const covered = {};
    legs.forEach(function (leg) {
        if (leg.category === 'subsidy' && leg.date && !covered[leg.date]) {
            covered[leg.date] = true;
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
        return require("utils/geo").cachedCity();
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

  };
  defs["utils/holidays"] = function (module, exports, require) {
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

  };
  defs["utils/picker"] = function (module, exports, require) {
// 页内选择器：不依赖原生 <picker>、<switch>，也不依赖 template / fixed 定位
const dateUtil = require("utils/date");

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

  };
  defs["pages/stats/stats"] = function (module, exports, require) {
const store = require("utils/store");
const picker = require("utils/picker");
const ledger = require("utils/ledger");
const expenseUtil = require("utils/expense");

const PAGE = {
    data: {
        lp: picker.emptyListState(),
        year: 0,
        years: [],
        yearIndex: 0,
        hasData: false,
        summary: { totalText: '0.00', count: 0, activeDays: 0, avgText: '0.00' },
        months: [],
        cities: [],
        breakdown: [],
    },

    onShow() {
        this.load();
    },

    onLoad() {
        this.load();
    },

    load() {
        const legs = store.legStore.list().data;
        const thisYear = new Date().getFullYear();
        const yearSet = {};
        legs.forEach(function (leg) {
            const year = Number((leg.date || '').slice(0, 4));
            if (year) {
                yearSet[year] = true;
            }
        });
        yearSet[thisYear] = true;
        const years = Object.keys(yearSet).map(Number).sort(function (a, b) {
            return b - a;
        });

        let year = this.data.year || thisYear;
        if (years.indexOf(year) < 0) {
            year = years[0];
        }
        const yearIndex = years.indexOf(year);

        const summary = ledger.yearSummary(legs, year);
        const prefix = String(year) + '-';
        const yearLegs = legs.filter(function (leg) {
            return (leg.date || '').indexOf(prefix) === 0;
        });
        const breakdown = expenseUtil.summarize(yearLegs).breakdown;

        this.setData({
            year: year,
            years: years,
            yearIndex: yearIndex,
            hasData: summary.count > 0,
            summary: {
                totalText: summary.totalText,
                count: summary.count,
                activeDays: summary.activeDays,
                avgText: summary.avgText,
            },
            months: summary.months,
            cities: summary.cities,
            breakdown: breakdown,
        });
    },

    openYearPicker() {
        this.setData({
            lp: {
                show: true,
                field: 'year',
                value: String(this.data.year),
                items: this.data.years.map(function (item) {
                    return String(item);
                }),
            },
        });
    },

    applyPicked(picked) {
        if (picked.field !== 'year') {
            return;
        }
        const year = Number(picked.value);
        const index = this.data.years.indexOf(year);
        this.setData({ year: year, yearIndex: index < 0 ? 0 : index });
        this.load();
    },

    handlePrev() {
        const index = this.data.yearIndex + 1;
        if (index >= this.data.years.length) {
            return;
        }
        this.setData({ year: this.data.years[index], yearIndex: index });
        this.load();
    },

    handleNext() {
        const index = this.data.yearIndex - 1;
        if (index < 0) {
            return;
        }
        this.setData({ year: this.data.years[index], yearIndex: index });
        this.load();
    },
    /* 页内选择器：字面定义，避免依赖运行时混入 */
    lpOpen(event) {
        return picker.datePickerMethods.lpOpen.call(this, event);
    },
    lpPick(event) {
        return picker.datePickerMethods.lpPick.call(this, event);
    },
    lpClose(event) {
        return picker.datePickerMethods.lpClose.call(this, event);
    },
    lpNoop(event) {
        return picker.datePickerMethods.lpNoop.call(this, event);
    },

};

Page(PAGE);

  };
  defs["utils/expense"] = function (module, exports, require) {
const money = require("utils/money");
const dateUtil = require("utils/date");
const store = require("utils/store");
const ledger = require("utils/ledger");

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

  };
  defs["utils/ledger"] = function (module, exports, require) {
const dateUtil = require("utils/date");
const money = require("utils/money");
const store = require("utils/store");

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

  };
  defs["pages/period/period"] = function (module, exports, require) {
const store = require("utils/store");
const picker = require("utils/picker");
const money = require("utils/money");
const dateUtil = require("utils/date");
const recurring = require("utils/recurring");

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

  };
  defs["pages/report/report"] = function (module, exports, require) {
const store = require("utils/store");
const ledger = require("utils/ledger");
const expenseUtil = require("utils/expense");
const dateUtil = require("utils/date");
const money = require("utils/money");
const paging = require("utils/paging");

const W = paging.PAGE_W;
const H = paging.PAGE_H;
const ROW_H = paging.ROW_H;
const HEAD_H = paging.HEAD_H;
const TABLE_TOP = paging.TABLE_TOP;
const PAD = 60;
const LEFT = PAD;
const RIGHT = W - PAD;
// 690rpx 宽 → A4 高的显示尺寸
const CANVAS_RPX_H = Math.round((690 * H) / W);

function fitText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) {
        return text;
    }
    let cut = text;
    while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) {
        cut = cut.slice(0, -1);
    }
    return cut + '…';
}

Page({
    data: {
        reportId: '',
        viewState: 'loading',
        canvasHeightRpx: CANVAS_RPX_H,
        pageIndex: 0,
        pageTotal: 1,
        status: 'draft',
        statusText: '待提交',
        statusTone: 'wait',
        totalText: '0.00',
        upperText: '零元整',
        countText: '0 笔',
        rangeText: '',
        exporting: false,
        imagePaths: [],
        confirmShow: false,
        authShow: false,
    },

    onLoad(options) {
        if (!options || !options.id) {
            this.setData({ viewState: 'error' });
            return;
        }
        this.setData({ reportId: options.id });
        this.load();
    },

    onUnload() {
        this.canvasNode = null;
    },

    load() {
        const reportResult = store.reportStore.getById(this.data.reportId);
        if (reportResult.error || !reportResult.data) {
            this.setData({ viewState: 'error' });
            return;
        }
        const report = reportResult.data;
        const allLegs = store.legStore.list().data;
        const ids = report.legIds || [];
        const legs = ledger.sortAsc(allLegs.filter(function (leg) {
            return ids.indexOf(leg.id) >= 0;
        }));
        const sum = expenseUtil.summarize(legs);
        const settings = store.getSettings();
        const status = store.statusOf(report.status);

        const rows = legs.map(function (leg) {
            const view = expenseUtil.decorate(leg);
            const desc = view.subtitle ? view.title + '　' + view.subtitle : view.title;
            return {
                // 住宿跨天不在这里堆日期（列窄会压到类别列），退房日已写在描述里
                date: view.dayText,
                category: view.categoryName,
                desc: desc,
                amount: view.amountText,
                tone: view.tone,
            };
        });

        const pages = paging.buildPages(rows, sum.totalCents);

        this.doc = {
            pages: pages,
            subjects: paging.subjectSummary(legs),
            ownerText: settings.ownerName || '　',
            deptText: settings.department || '　',
            rangeText: (report.from || '') + '  至  ' + (report.to || ''),
            daysText: dateUtil.dayCount(report.from, report.to) + ' 天',
            totalText: sum.totalText,
            upperText: sum.upperText,
            countText: sum.count + ' 笔',
            photoText: sum.photoCount + ' 张',
            noText: 'NO. ' + String(report.createdAt || Date.now()).slice(-8),
        };

        this.setData({
            viewState: 'ready',
            pageIndex: 0,
            pageTotal: pages.length || 1,
            status: report.status,
            statusText: status.text,
            statusTone: status.tone,
            totalText: sum.totalText,
            upperText: sum.upperText,
            countText: sum.count + ' 笔',
            rangeText: dateUtil.dayLabel(report.from) + ' — ' + dateUtil.dayLabel(report.to),
        }, () => {
            const self = this;
            setTimeout(function () {
                self.render();
            }, 120);
        });
    },

    render() {
        const self = this;
        wx.createSelectorQuery().select('#reportCanvas').fields({ node: true, size: true }).exec(function (res) {
            if (!res || !res[0] || !res[0].node) {
                return;
            }
            const canvas = res[0].node;
            // 页高固定为 A4 比例，翻页只重绘不重设尺寸，导出才稳定
            canvas.width = W;
            canvas.height = H;
            self.canvasNode = canvas;
            self.paintCurrent();
        });
    },

    paintCurrent() {
        if (!this.canvasNode || !this.doc) {
            return;
        }
        const ctx = this.canvasNode.getContext('2d');
        const page = this.doc.pages[this.data.pageIndex] || this.doc.pages[0];
        if (!page) {
            return;
        }
        this.paint(ctx, this.doc, page);
    },

    /** 画一页。页高固定，续页重复报销人与标题，散页了也认得出是谁的 */
    paint(ctx, doc, page) {
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);

        // ---- 单号 ----
        ctx.fillStyle = '#8e8e93';
        ctx.font = '20px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(doc.noText, RIGHT, 56);

        // ---- 标题 ----
        ctx.fillStyle = '#1c1c1e';
        ctx.font = 'bold 44px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('差 旅 费 报 销 单', W / 2, 100);
        ctx.fillRect(LEFT, 122, RIGHT - LEFT, 3);
        ctx.fillRect(LEFT, 130, RIGHT - LEFT, 1);

        // ---- 信息区 ----
        ctx.textAlign = 'left';
        ctx.font = '24px sans-serif';
        const labelW = 110;
        const colA = LEFT;
        const colB = 560;

        function pair(x, y, label, value) {
            ctx.fillStyle = '#8e8e93';
            ctx.fillText(label, x, y);
            ctx.fillStyle = '#1c1c1e';
            ctx.fillText(fitText(ctx, value, RIGHT - (x + labelW - 24)), x + labelW - 24, y);
        }

        pair(colA, 186, '报销人', doc.ownerText);
        pair(colB, 186, '部门', doc.deptText);
        if (page.isFirst) {
            pair(colA, 232, '出差日期', doc.rangeText);
            pair(colB, 232, '天数', doc.daysText);
        } else {
            ctx.fillStyle = '#8e8e93';
            ctx.fillText('（续上页）', colA, 232);
            pair(colB, 232, '出差日期', doc.rangeText);
        }

        ctx.fillStyle = '#e5e5ea';
        ctx.fillRect(LEFT, 258, RIGHT - LEFT, 2);

        // ---- 表头 ----
        const colDate = LEFT + 6;
        const colCat = LEFT + 140;
        const colDesc = LEFT + 280;
        const colAmtRight = RIGHT - 10;

        ctx.fillStyle = '#f2f2f7';
        ctx.fillRect(LEFT, TABLE_TOP, RIGHT - LEFT, HEAD_H);

        ctx.fillStyle = '#6e6e73';
        ctx.font = 'bold 24px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('日期', colDate, TABLE_TOP + 37);
        ctx.fillText('类别', colCat, TABLE_TOP + 37);
        ctx.fillText('行程 / 事项', colDesc, TABLE_TOP + 37);
        ctx.textAlign = 'right';
        ctx.fillText('金额 (元)', colAmtRight, TABLE_TOP + 37);

        ctx.fillStyle = '#e5e5ea';
        ctx.fillRect(LEFT, TABLE_TOP + HEAD_H, RIGHT - LEFT, 2);

        // ---- 明细 ----
        let y = TABLE_TOP + HEAD_H;
        ctx.textAlign = 'left';
        page.rows.forEach(function (row, index) {
            const top = y + index * ROW_H;
            if (index % 2 === 1) {
                ctx.fillStyle = '#fafafa';
                ctx.fillRect(LEFT, top, RIGHT - LEFT, ROW_H);
            }
            const base = top + 36;
            ctx.fillStyle = '#3a3a3c';
            ctx.font = '23px sans-serif';
            ctx.fillText(row.date, colDate, base);
            ctx.fillText(row.category, colCat, base);
            ctx.fillStyle = '#1c1c1e';
            const desc = fitText(ctx, row.desc, colAmtRight - colDesc - 150);
            ctx.fillText(desc, colDesc, base);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#1c1c1e';
            ctx.fillText(row.amount, colAmtRight, base);
            ctx.textAlign = 'left';

            ctx.fillStyle = '#f2f2f7';
            ctx.fillRect(LEFT, top + ROW_H - 1, RIGHT - LEFT, 1);
        });

        y = y + page.rows.length * ROW_H;

        // ---- 竖线 ----
        ctx.fillStyle = '#e5e5ea';
        ctx.fillRect(LEFT + 130, TABLE_TOP, 1, y - TABLE_TOP);
        ctx.fillRect(LEFT + 270, TABLE_TOP, 1, y - TABLE_TOP);
        ctx.fillRect(RIGHT - 140, TABLE_TOP, 1, y - TABLE_TOP);

        if (page.isLast) {
            this.paintTotals(ctx, doc, y, colAmtRight);
        } else {
            ctx.fillStyle = '#c7c7cc';
            ctx.font = '22px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText('（接下页）', LEFT + 4, y + 34);
        }

        // ---- 页码 ----
        ctx.fillStyle = '#c7c7cc';
        ctx.font = '19px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('第 ' + (page.index + 1) + ' 页 / 共 ' + page.total + ' 页', W / 2, H - 34);
    },

    /** 合计 + 分项小计 + 附件 + 签字，只画在末页 */
    paintTotals(ctx, doc, y, colAmtRight) {
        const sumTop = y + 22;
        ctx.fillStyle = '#f2f2f7';
        ctx.fillRect(LEFT, sumTop, RIGHT - LEFT, 62);

        ctx.fillStyle = '#6e6e73';
        ctx.font = '26px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('合计（大写）', LEFT + 16, sumTop + 41);

        ctx.fillStyle = '#1c1c1e';
        ctx.font = '24px sans-serif';
        ctx.fillText(fitText(ctx, doc.upperText, 400), LEFT + 210, sumTop + 41);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 34px sans-serif';
        ctx.fillText('¥' + doc.totalText, colAmtRight, sumTop + 43);

        // 分项小计：财务按科目审，零金额也列出来
        ctx.textAlign = 'left';
        ctx.fillStyle = '#8e8e93';
        ctx.font = '22px sans-serif';
        ctx.fillText('分项小计', LEFT + 4, sumTop + 90);

        let sy = sumTop + 98;
        doc.subjects.forEach(function (item) {
            ctx.textAlign = 'left';
            ctx.fillStyle = item.empty ? '#c7c7cc' : '#6e6e73';
            ctx.font = '24px sans-serif';
            ctx.fillText(item.name, LEFT + 4, sy + 24);

            ctx.textAlign = 'right';
            ctx.fillStyle = item.empty ? '#c7c7cc' : '#1c1c1e';
            ctx.fillText(item.empty ? '—' : item.amountText, colAmtRight, sy + 24);
            sy += 34;
        });

        // 附件说明
        const noteY = sy + 22;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#8e8e93';
        ctx.font = '22px sans-serif';
        ctx.fillText('共 ' + doc.countText + ' · 附发票 ' + doc.photoText, LEFT + 4, noteY);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#c7c7cc';
        ctx.font = '19px sans-serif';
        ctx.fillText('本单由「差旅流水单」生成 · 明细与附件均留档', RIGHT, noteY);

        // 签字区
        const signTop = noteY + 26;
        ctx.fillStyle = '#e5e5ea';
        ctx.fillRect(LEFT, signTop, RIGHT - LEFT, 2);

        const signY = signTop + 62;
        const third = (RIGHT - LEFT) / 3;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#6e6e73';
        ctx.font = '23px sans-serif';
        ctx.fillText('报销人签字：', LEFT + 4, signY);
        ctx.fillText('部门审核：', LEFT + third + 10, signY);
        ctx.fillText('财务审批：', LEFT + third * 2 + 10, signY);

        ctx.fillStyle = '#d1d1d6';
        ctx.fillRect(LEFT + 130, signY + 8, third - 150, 2);
        ctx.fillRect(LEFT + third + 120, signY + 8, third - 150, 2);
        ctx.fillRect(LEFT + third * 2 + 120, signY + 8, third - 150, 2);
    },

    handlePrevPage() {
        const index = this.data.pageIndex;
        if (index <= 0) {
            return;
        }
        // setData 之后 this.data 已经同步更新，画布直接重绘，不用等视图
        this.setData({ pageIndex: index - 1 });
        this.paintCurrent();
    },

    handleNextPage() {
        const index = this.data.pageIndex;
        if (index >= this.data.pageTotal - 1) {
            return;
        }
        this.setData({ pageIndex: index + 1 });
        this.paintCurrent();
    },

    /** 逐页画 + 逐页导出：一页就是一张 A4，存相册后直接打印 */
    exportImages(thenSave) {
        const self = this;
        if (!this.canvasNode || !this.doc) {
            wx.showToast({ title: '单据还没画好', icon: 'none' });
            return;
        }
        const pages = this.doc.pages;
        this.setData({ exporting: true });
        const paths = [];
        let cursor = 0;

        function next() {
            if (cursor >= pages.length) {
                self.setData({ exporting: false, imagePaths: paths });
                self.paintCurrent();
                if (thenSave) {
                    self.saveAll(paths);
                } else {
                    wx.previewImage({ urls: paths });
                }
                return;
            }
            const ctx = self.canvasNode.getContext('2d');
            self.paint(ctx, self.doc, pages[cursor]);
            setTimeout(function () {
                wx.canvasToTempFilePath({
                    canvas: self.canvasNode,
                    x: 0,
                    y: 0,
                    width: W,
                    height: H,
                    destWidth: W,
                    destHeight: H,
                    fileType: 'jpg',
                    quality: 0.92,
                    success(res) {
                        paths.push(res.tempFilePath);
                        cursor += 1;
                        next();
                    },
                    fail() {
                        self.setData({ exporting: false, imagePaths: paths });
                        self.paintCurrent();
                        wx.showToast({ title: '导出中断', icon: 'none' });
                    },
                });
            }, 60);
        }

        next();
    },

    saveAll(paths) {
        const self = this;
        if (!paths || !paths.length) {
            return;
        }
        let cursor = 0;
        let saved = 0;

        function step() {
            if (cursor >= paths.length) {
                wx.showToast({ title: '已存 ' + saved + ' 张', icon: 'success' });
                return;
            }
            wx.saveImageToPhotosAlbum({
                filePath: paths[cursor],
                success() {
                    saved += 1;
                    cursor += 1;
                    step();
                },
                fail(err) {
                    if (String(err.errMsg).indexOf('auth') >= 0) {
                        self.setData({ authShow: true });
                        return;
                    }
                    wx.showToast({ title: '保存失败', icon: 'none' });
                },
            });
        }

        step();
    },

    exportImage() {
        this.exportImages(false);
    },

    saveToAlbum() {
        this.exportImages(true);
    },

    handleOpenSetting() {
        this.setData({ authShow: false });
        wx.openSetting();
    },

    cancelAuth() {
        this.setData({ authShow: false });
    },

    handleCopyText() {
        const doc = this.doc;
        if (!doc) {
            return;
        }
        const lines = [
            '差旅费报销单',
            '报销人：' + doc.ownerText + '　部门：' + doc.deptText,
            '出差日期：' + doc.rangeText + '（' + doc.daysText + '）',
            '------------------------------',
        ];
        doc.pages.forEach(function (page) {
            page.rows.forEach(function (row) {
                lines.push(row.date + ' ' + row.category + ' ' + row.desc + '   ¥' + row.amount);
            });
        });
        lines.push('------------------------------');
        lines.push('分项小计：');
        doc.subjects.forEach(function (item) {
            if (!item.empty) {
                lines.push('  ' + item.name + '　¥' + item.amountText + '（' + item.count + ' 笔）');
            }
        });
        lines.push('合计：¥' + doc.totalText + '（' + doc.upperText + '）');
        lines.push('共 ' + doc.countText + '，附发票 ' + doc.photoText);
        wx.setClipboardData({
            data: lines.join('\n'),
            success() {
                wx.showToast({ title: '明细已复制', icon: 'success' });
            },
        });
    },

    handleAdvanceStatus() {
        const current = this.data.status;
        let next = 'submitted';
        if (current === 'submitted') {
            next = 'settled';
        } else if (current === 'settled') {
            next = 'settled';
        }
        const labels = { submitted: '已提交', settled: '已到账' };
        if (current === 'settled') {
            wx.showToast({ title: '这张单已经到账了', icon: 'none' });
            return;
        }
        const result = store.reportStore.update(this.data.reportId, { status: next });
        if (result.error) {
            wx.showToast({ title: '更新失败', icon: 'none' });
            return;
        }
        const status = store.statusOf(next);
        this.setData({
            status: next,
            statusText: status.text,
            statusTone: status.tone,
        });
        wx.showToast({ title: '已标记' + labels[next], icon: 'success' });
    },

    handleRemove() {
        this.setData({ confirmShow: true });
    },

    cancelRemove() {
        this.setData({ confirmShow: false });
    },

    doRemove() {
        this.setData({ confirmShow: false });
        const result = store.reportStore.remove(this.data.reportId);
        if (result.error) {
            this.setData({ viewState: 'error' });
            return;
        }
        wx.showToast({ title: '已撤销', icon: 'success', duration: 800 });
        setTimeout(function () {
            wx.navigateBack();
        }, 400);
    },

    onShareAppMessage() {
        return {
            title: '差旅费报销单 ¥' + this.data.totalText,
            path: '/pages/index/index',
        };
    },
});

  };
  defs["pages/reports/reports"] = function (module, exports, require) {
const store = require("utils/store");
const picker = require("utils/picker");
const ledger = require("utils/ledger");
const expenseUtil = require("utils/expense");
const dateUtil = require("utils/date");
const money = require("utils/money");

/** 模块级函数：放进 Page 里再在 map 回调里用 this 调，this 不是页面实例 */
function formatCreated(stamp) {
    if (!stamp) {
        return '';
    }
    const date = new Date(stamp);
    return (date.getMonth() + 1) + '/' + date.getDate() + ' 生成';
}

const PAGE = {
    data: {
        dp: picker.emptyState(),
        viewState: 'loading',
        pending: { totalText: '0.00', count: 0 },
        pendingDays: 0,
        reports: [],
        showComposer: false,
        from: '',
        to: '',
        fromDisplay: '',
        toDisplay: '',
        preview: { count: 0, totalText: '0.00', upperText: '零元整', ready: false },
    },

    onShow() {
        this.load();
    },

    onPullDownRefresh() {
        this.load();
        wx.stopPullDownRefresh();
    },

    load() {
        const legs = store.legStore.list().data;
        const reportList = store.reportStore.list().data;
        const pending = ledger.pendingLegs(legs, reportList);
        const pendingSum = expenseUtil.summarize(pending);
        const days = {};
        pending.forEach(function (leg) {
            if (leg.date) {
                days[leg.date] = true;
            }
        });

        const reports = reportList.slice().sort(function (a, b) {
            return (b.createdAt || 0) - (a.createdAt || 0);
        }).map(function (report) {
            const status = store.statusOf(report.status);
            return {
                id: report.id,
                title: report.title || '差旅费报销',
                rangeText: (report.from ? dateUtil.dayLabel(report.from) : '—') + ' 至 ' + (report.to ? dateUtil.dayLabel(report.to) : '—'),
                status: report.status,
                statusText: status.text,
                statusTone: status.tone,
                totalText: money.format(report.totalCents),
                countText: (report.legIds ? report.legIds.length : 0) + ' 笔',
                createdText: formatCreated(report.createdAt),
            };
        });

        this.setData({
            viewState: 'ready',
            pending: { totalText: pendingSum.totalText, count: pendingSum.count },
            pendingDays: Object.keys(days).length,
            reports: reports,
        });
    },

    handleOpenComposer() {
        const legs = store.legStore.list().data;
        const reportList = store.reportStore.list().data;
        const pending = ledger.pendingLegs(legs, reportList);
        if (!pending.length) {
            wx.showToast({ title: '没有待报销的记录了', icon: 'none' });
            return;
        }
        const dates = pending.map(function (leg) {
            return leg.date;
        }).filter(Boolean).sort();
        const from = dates[0] || dateUtil.today();
        const to = dates[dates.length - 1] || dateUtil.today();
        this.setData({
            showComposer: true,
            from: from,
            to: to,
            fromDisplay: from,
            toDisplay: to,
        });
        this.refreshPreview();
    },

    handleCloseComposer() {
        this.setData({ showComposer: false });
    },

    applyPicked(picked) {
        const field = picked.field;
        if (field !== 'from' && field !== 'to') {
            return;
        }
        const patch = {};
        patch[field] = picked.value;
        patch[field + 'Display'] = picked.value;
        this.setData(patch);
        this.refreshPreview();
    },

    refreshPreview() {
        const legs = store.legStore.list().data;
        const reportList = store.reportStore.list().data;
        const pending = ledger.pendingLegs(legs, reportList);
        const from = this.data.from;
        const to = this.data.to;
        const picked = ledger.pickRange(pending, from, to);
        const sum = expenseUtil.summarize(picked);
        // 住宿是「一张票管一段」，跨出所选区间的会整笔带进来，得说清楚
        let crossCount = 0;
        picked.forEach(function (leg) {
            const span = ledger.spanOf(leg);
            if (span && ((from && span.start < from) || (to && span.end > to))) {
                crossCount += 1;
            }
        });
        this.setData({
            preview: {
                count: sum.count,
                totalText: sum.totalText,
                upperText: sum.upperText,
                ready: sum.count > 0,
                crossText: crossCount > 0
                    ? '含 ' + crossCount + ' 笔日期跨出所选区间，按整笔金额计入'
                    : '',
            },
        });
    },

    handleCreate() {
        const data = this.data;
        const legs = store.legStore.list().data;
        const reportList = store.reportStore.list().data;
        const pending = ledger.pendingLegs(legs, reportList);
        const picked = ledger.pickRange(pending, data.from, data.to);
        if (!picked.length) {
            wx.showToast({ title: '这段时间没有可报的记录', icon: 'none' });
            return;
        }
        const sum = expenseUtil.summarize(picked);
        const report = {
            id: store.genId('r_'),
            from: data.from,
            to: data.to,
            title: dateUtil.dayLabel(data.from) + ' — ' + dateUtil.dayLabel(data.to) + ' 差旅费',
            legIds: picked.map(function (leg) {
                return leg.id;
            }),
            totalCents: sum.totalCents,
            status: 'draft',
            createdAt: Date.now(),
        };
        const result = store.reportStore.create(report);
        if (result.error) {
            wx.showToast({ title: '生成失败，请重试', icon: 'none' });
            return;
        }
        this.setData({ showComposer: false });
        wx.navigateTo({ url: '/pages/report/report?id=' + report.id });
    },

    handleOpenReport(event) {
        const id = event.currentTarget.dataset.id;
        if (!id) {
            return;
        }
        wx.navigateTo({ url: '/pages/report/report?id=' + id });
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

  };
  defs["pages/entry/entry"] = function (module, exports, require) {
const store = require("utils/store");
const picker = require("utils/picker");
const money = require("utils/money");
const dateUtil = require("utils/date");
const ledger = require("utils/ledger");
const geo = require("utils/geo");

const CATEGORIES = store.CATEGORIES;
const ROUTE_KEYS = ['taxi', 'train', 'flight'];

function idOf() {
    return store.genId('l_');
}

const PAGE = {
    data: {
        dp: picker.emptyState(),
        isEdit: false,
        id: '',
        categories: CATEGORIES,
        category: 'taxi',
        isRoute: true,
        isHotel: false,
        isSubsidy: false,
        isSimple: false,

        date: '',
        dateDisplay: '',
        weekdayText: '',

        fromPlace: '',
        toPlace: '',
        vehicleNo: '',
        fromPlaceholder: '如 郑州东站',
        toPlacePlaceholder: '如 渭南中心医院',

        city: '',
        cityPlaceholder: '如 渭南',

        hotelName: '',
        nights: '1',
        unitPrice: '',
        endDate: '',
        endDateDisplay: '',
        endWeekdayText: '',
        spanHint: '',

        days: '1',
        perDay: '',

        amount: '',
        autoHint: '',
        note: '',
        notePlaceholder: '备注（可选）',
        invoiceNo: '',
        photos: [],
        billId: '',

        currentPlace: '',
        saving: false,
        confirmShow: false,
        errorText: '',
    },

    onLoad(options) {
        const settings = store.getSettings();
        const legs = store.legStore.list().data;
        const place = ledger.currentPlace(legs);
        const currentPlace = place ? place.place : '';

        const today = dateUtil.today();
        const patch = {
            perDay: money.centsToInput(settings.subsidyPerDayCents),
            date: today,
            dateDisplay: today,
            weekdayText: dateUtil.weekday(today),
            city: currentPlace,
            currentPlace: currentPlace,
        };

        const streak = ledger.tripStreak(legs);
        if (streak.active && streak.days > 0) {
            patch.days = String(streak.days);
        }

        // 没有可推断的地点时，让手机自己定位。
        // 异步回来，用户已经动手填了就不覆盖。
        if (!currentPlace) {
            const self0 = this;
            geo.locate().then(function (res) {
                if (!res.ok || !res.city) {
                    return;
                }
                const typed = (self0.data.city || '').trim();
                if (typed && typed !== self0.data.currentPlace) {
                    return;
                }
                self0.setData({
                    city: res.city,
                    currentPlace: res.city,
                    cityPlaceholder: res.city,
                });
            });
        }

        // 从周期费用页点「记一笔」过来：名称、金额、账单 id 一起带过来
        const params = options || {};
        if (params.note) {
            patch.note = decodeURIComponent(params.note);
        }
        if (params.amount) {
            patch.amount = decodeURIComponent(params.amount);
        }
        if (params.bill) {
            patch.billId = params.bill;
        }

        this.setData(patch);

        if (params.id) {
            this.fillFromExisting(params.id);
            return;
        }

        const initialCategory = params.category ? params.category : 'taxi';
        this.applyCategory(initialCategory, true);
        this.recalc();
    },

    fillFromExisting(id) {
        const result = store.legStore.getById(id);
        if (result.error || !result.data) {
            wx.showToast({ title: '记录不存在', icon: 'none' });
            setTimeout(function () {
                wx.navigateBack();
            }, 800);
            return;
        }
        const leg = result.data;
        const settings = store.getSettings();
        const photos = store.getPhotos(leg.id).map(function (src, index) {
            return { id: 'p' + index, src: src };
        });

        this.setData({
            isEdit: true,
            id: leg.id,
            date: leg.date || dateUtil.today(),
            dateDisplay: leg.date || dateUtil.today(),
            weekdayText: dateUtil.weekday(leg.date),
            fromPlace: leg.fromPlace || '',
            toPlace: leg.toPlace || '',
            vehicleNo: leg.vehicleNo || '',
            city: leg.city || '',
            hotelName: leg.hotelName || '',
            nights: leg.nights ? String(leg.nights) : '1',
            unitPrice: leg.unitPriceCents ? money.centsToInput(leg.unitPriceCents) : '',
            days: leg.days ? String(leg.days) : '1',
            perDay: leg.perDayCents
                ? money.centsToInput(leg.perDayCents)
                : money.centsToInput(settings.subsidyPerDayCents),
            amount: money.centsToInput(leg.amountCents),
            note: leg.note || '',
            invoiceNo: leg.invoiceNo || '',
            photos: photos,
        });
        this.applyCategory(leg.category, true);
        this.recalc();
    },

    applyCategory(key, silent) {
        const isRoute = ROUTE_KEYS.indexOf(key) >= 0;
        const isHotel = key === 'hotel';
        const isSubsidy = key === 'subsidy';
        const isSimple = key === 'meal' || key === 'other' || key === 'housing';
        let fromPlaceholder = '如 郑州东站';
        let toPlacePlaceholder = '如 渭南中心医院';
        if (key === 'taxi') {
            fromPlaceholder = this.data.currentPlace ? '默认 ' + this.data.currentPlace : '如 渭南站';
            toPlacePlaceholder = '如 中心医院';
        } else if (key === 'train') {
            fromPlaceholder = this.data.currentPlace ? '默认 ' + this.data.currentPlace : '如 郑州东';
            toPlacePlaceholder = '如 渭南';
        } else if (key === 'flight') {
            fromPlaceholder = '如 郑州';
            toPlacePlaceholder = '如 西安';
        }
        let notePlaceholder = '备注（可选）';
        if (key === 'meal') {
            notePlaceholder = '吃了什么（如：晚饭 面）';
        } else if (key === 'other') {
            notePlaceholder = '这笔是什么（如：快递费 寄报告）';
        } else if (key === 'housing') {
            notePlaceholder = '交的是什么（如：12 月电费、一季度物业费）';
        }

        const patch = {
            category: key,
            isRoute: isRoute,
            isHotel: isHotel,
            isSubsidy: isSubsidy,
            isSimple: isSimple,
            fromPlaceholder: fromPlaceholder,
            toPlacePlaceholder: toPlacePlaceholder,
            notePlaceholder: notePlaceholder,
        };

        if (!this.data.isEdit && isRoute && !this.data.fromPlace && this.data.currentPlace) {
            patch.fromPlace = this.data.currentPlace;
        }
        this.setData(patch);
        if (!silent) {
            this.recalc();
        }
    },

    handleCategory(event) {
        const key = event.currentTarget.dataset.key;
        if (key === this.data.category) {
            return;
        }
        this.applyCategory(key);
    },

    recalc() {
        const category = this.data.category;
        if (category === 'hotel') {
            const nights = Math.max(0, Number(this.data.nights) || 0);
            const unit = money.inputToCents(this.data.unitPrice);
            const cents = nights * unit;
            // 一张票管一段：入住日 + 晚数 = 离店日
            const endDate = nights > 0 ? dateUtil.addDays(this.data.date, nights) : '';
            this.setData({
                amount: cents > 0 ? money.centsToInput(cents) : '',
                endDate: endDate,
                endDateDisplay: endDate,
                endWeekdayText: endDate ? dateUtil.weekday(endDate) : '',
                spanHint: nights > 0 && endDate
                    ? dateUtil.dayLabel(this.data.date) + ' 入住 · ' + dateUtil.dayLabel(endDate) + ' ' + dateUtil.weekday(endDate) + ' 离店，共 ' + nights + ' 晚'
                    : '填晚数，离店日自动算出来',
                autoHint: nights > 0 && unit > 0
                    ? nights + ' 晚 × ¥' + money.format(unit) + ' = ¥' + money.format(cents)
                    : '填晚数和每晚价格，自动算总额',
            });
            return;
        }
        if (category === 'subsidy') {
            const days = Math.max(0, Number(this.data.days) || 0);
            const perDay = money.inputToCents(this.data.perDay);
            const cents = days * perDay;
            this.setData({
                amount: cents > 0 ? money.centsToInput(cents) : '',
                autoHint: days > 0 && perDay > 0
                    ? days + ' 天 × ¥' + money.format(perDay) + ' = ¥' + money.format(cents)
                    : '填天数，按标准自动算',
            });
            return;
        }
        this.setData({ autoHint: '' });
    },

    handleInput(event) {
        const field = event.currentTarget.dataset.field;
        const patch = {};
        patch[field] = event.detail.value;
        this.setData(patch);
        if (field === 'nights' || field === 'unitPrice' || field === 'days' || field === 'perDay') {
            this.recalc();
        }
    },

    applyPicked(picked) {
        if (picked.field !== 'date') {
            return;
        }
        const value = picked.value;
        const self = this;
        this.setData({
            date: value,
            dateDisplay: value,
            weekdayText: dateUtil.weekday(value),
        }, function () {
            if (self.data.category === 'hotel') {
                self.recalc();
            }
        });
    },

    handleAddPhoto() {
        const remain = 4 - this.data.photos.length;
        if (remain <= 0) {
            wx.showToast({ title: '最多 4 张', icon: 'none' });
            return;
        }
        const self = this;
        wx.chooseMedia({
            count: remain,
            mediaType: ['image'],
            sizeType: ['compressed'],
            sourceType: ['camera', 'album'],
            success(res) {
                const tasks = res.tempFiles.map(function (file) {
                    return self.readAsDataUrl(file.tempFilePath);
                });
                Promise.all(tasks).then(function (list) {
                    const photos = self.data.photos.concat(list.filter(Boolean).map(function (src, index) {
                        return { id: 'p' + Date.now() + index, src: src };
                    }));
                    self.setData({ photos: photos });
                }).catch(function () {
                    wx.showToast({ title: '图片读取失败', icon: 'none' });
                });
            },
        });
    },

    readAsDataUrl(filePath) {
        function compress() {
            return new Promise(function (resolve) {
                wx.compressImage({
                    src: filePath,
                    quality: 25,
                    compressedWidth: 720,
                    success(res) {
                        resolve(res.tempFilePath);
                    },
                    fail() {
                        resolve(filePath);
                    },
                });
            });
        }
        return compress().then(function (path) {
            return new Promise(function (resolve) {
                wx.getFileSystemManager().readFile({
                    filePath: path,
                    encoding: 'base64',
                    success(res) {
                        resolve('data:image/jpeg;base64,' + res.data);
                    },
                    fail() {
                        resolve('');
                    },
                });
            });
        });
    },

    handlePhotoTap(event) {
        const index = Number(event.currentTarget.dataset.index);
        const urls = this.data.photos.map(function (item) {
            return item.src;
        });
        if (!urls[index]) {
            return;
        }
        wx.previewImage({ urls: urls, current: urls[index] });
    },

    handlePhotoRemove(event) {
        const index = Number(event.currentTarget.dataset.index);
        const photos = this.data.photos.slice();
        photos.splice(index, 1);
        this.setData({ photos: photos });
    },

    buildPayload() {
        const category = this.data.category;
        const amountCents = money.inputToCents(this.data.amount);
        if (amountCents <= 0) {
            return { error: '先把金额填上' };
        }
        if (ROUTE_KEYS.indexOf(category) >= 0 && !this.data.toPlace.trim()) {
            return { error: '填一下终点，位置才能接着往下走' };
        }

        const now = Date.now();
        const payload = {
            id: this.data.isEdit ? this.data.id : idOf(),
            date: this.data.date,
            category: category,
            amountCents: amountCents,
            note: this.data.note.trim(),
            invoiceNo: this.data.invoiceNo.trim(),
            photoCount: this.data.photos.length,
            updatedAt: now,
        };

        if (ROUTE_KEYS.indexOf(category) >= 0) {
            payload.fromPlace = this.data.fromPlace.trim();
            payload.toPlace = this.data.toPlace.trim();
            if (category === 'train' || category === 'flight') {
                payload.vehicleNo = this.data.vehicleNo.trim();
                payload.city = this.data.toPlace.trim();
            }
        } else {
            payload.city = this.data.city.trim() || this.data.currentPlace;
        }

        if (category === 'hotel') {
            payload.hotelName = this.data.hotelName.trim();
            payload.nights = Number(this.data.nights) || 1;
            payload.unitPriceCents = money.inputToCents(this.data.unitPrice);
            // 存下离店日，一张票对应一段日期
            payload.endDate = dateUtil.addDays(this.data.date, payload.nights);
        }
        if (category === 'subsidy') {
            payload.days = Number(this.data.days) || 1;
            payload.perDayCents = money.inputToCents(this.data.perDay);
        }

        if (!this.data.isEdit) {
            payload.createdAt = now;
        }
        return { data: payload, error: null };
    },

    handleSave() {
        if (this.data.saving) {
            return;
        }
        const built = this.buildPayload();
        if (built.error) {
            wx.showToast({ title: built.error, icon: 'none' });
            return;
        }
        this.setData({ saving: true });
        const result = this.data.isEdit
            ? store.legStore.update(this.data.id, built.data)
            : store.legStore.create(built.data);

        if (result.error) {
            this.setData({ saving: false });
            wx.showToast({ title: '保存失败，请重试', icon: 'none' });
            return;
        }
        store.savePhotos(built.data.id, this.data.photos.map(function (item) {
            return item.src;
        }));
        // 从周期费用页过来的，记完把「已交日期」回写到账单，下次到期日自动往后推
        if (this.data.billId) {
            store.billStore.update(this.data.billId, { lastPaidDate: built.data.date });
        }
        wx.showToast({ title: '已记上', icon: 'success', duration: 900 });
        setTimeout(function () {
            wx.navigateBack();
        }, 500);
    },

    handleDelete() {
        this.setData({ confirmShow: true });
    },

    cancelDelete() {
        this.setData({ confirmShow: false });
    },

    doDelete() {
        this.setData({ confirmShow: false });
        const self = this;
        const leg = store.legStore.getById(self.data.id).data;
        const result = store.legStore.remove(self.data.id);
        if (result.error) {
            self.setData({ errorText: '删除失败，请重试' });
            return;
        }
        store.savePhotos(self.data.id, []);
        // 自动补的补贴被手动删掉，就把这天记成「别再补」，否则一刷新又长回来
        if (leg && leg.auto && leg.category === 'subsidy' && leg.date) {
            const settings = store.getSettings();
            const skip = (settings.autoSubsidy.skipDates || []).slice();
            if (skip.indexOf(leg.date) < 0) {
                skip.push(leg.date);
            }
            store.saveSettings({ autoSubsidy: { skipDates: skip } });
        }
        wx.showToast({ title: '已删除', icon: 'success', duration: 800 });
        setTimeout(function () {
            wx.navigateBack();
        }, 400);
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

  };
  defs["pages/index/index"] = function (module, exports, require) {
const ledger = require("utils/ledger");
const expenseUtil = require("utils/expense");
const store = require("utils/store");
const money = require("utils/money");
const dateUtil = require("utils/date");
const recurring = require("utils/recurring");
const filterUtil = require("utils/filter");

function pad(value) {
    return value < 10 ? '0' + value : String(value);
}

/** 类别 key → 中文名，筛选提示里用 */
function categoryLabel(key) {
    for (let i = 0; i < store.CATEGORIES.length; i += 1) {
        if (store.CATEGORIES[i].key === key) {
            return store.CATEGORIES[i].name;
        }
    }
    return '其他';
}

/**
 * 筛选条件写在模块里，页面重建（Web 端切 tab 会销毁页面）后还能回到原样。
 * 小程序端页面常驻，用不到，但也不冲突。
 */
let lastFilter = { month: 'all', category: 'all' };

/** 当前钟点 HH:mm，用来判断今天是否已经过了提醒时间 */
function clockNow() {
    const now = new Date();
    return pad(now.getHours()) + ':' + pad(now.getMinutes());
}

Page({
    data: {
        viewState: 'loading',
        docNo: '',
        ownerText: '',
        place: null,
        streak: { active: false, days: 0, totalText: '0.00', legCount: 0, gapToToday: 0 },
        routes: [],
        groups: [],
        totals: { totalCents: 0, totalText: '0.00', upperText: '零元整', count: 0, photoCount: 0, breakdown: [] },
        pending: { totalText: '0.00', count: 0 },
        hasData: false,
        errorText: '',
        reminder: { show: false, sub: '', billText: '', todayCount: 0 },
        autoInfo: { on: false, text: '' },

        // 筛选：月份 + 类型（支付宝账单那种：一条筛选栏 + 底部弹层）
        filter: { month: lastFilter.month, category: lastFilter.category },
        filterActive: false,
        filterText: '',
        monthText: '全部账单',
        typeActive: false,
        typeText: '全部类型',
        monthPanel: { show: false, year: 0, title: '', cells: [] },
        typePanel: { show: false, draft: 'all', cells: [] },
        todaySum: { totalText: '0.00', count: 0 },
    },

    onShow() {
        // 页面被重建时把筛选补回来（Web 端切 tab 会重建）
        if (this.data.filter.month !== lastFilter.month || this.data.filter.category !== lastFilter.category) {
            this.setData({ filter: { month: lastFilter.month, category: lastFilter.category } });
        }
        this.load();
    },

    onPullDownRefresh() {
        this.load();
        wx.stopPullDownRefresh();
    },

    load() {
        const todayStr = dateUtil.today();

        // 先把今天该补的驻场补贴补上，再读数据，否则本程累计和待报销会少这一笔
        recurring.syncAutoSubsidy(store, todayStr);

        const legsResult = store.legStore.list();
        if (legsResult.error) {
            this.setData({ viewState: 'error', errorText: '读取本机数据失败，请重试。' });
            return;
        }
        const reportsResult = store.reportStore.list();
        const bills = store.billStore.list().data;
        const settings = store.getSettings();
        const legs = legsResult.data;
        const reports = reportsResult.data;
        // 只看选中范围的记录；「全部」时就是原样
        const filter = this.data.filter;
        const shown = filterUtil.apply(legs, filter);
        const pending = ledger.pendingLegs(shown, reports);
        const pendingSum = expenseUtil.summarize(pending);
        const streak = ledger.tripStreak(legs, settings.homeBase);
        const place = ledger.currentPlace(legs);
        const now = new Date();
        const ownerParts = [];
        if (settings.ownerName) {
            ownerParts.push(settings.ownerName);
        }
        if (settings.department) {
            ownerParts.push(settings.department);
        }

        const todayLegs = legs.filter(function (leg) {
            return leg.date === todayStr;
        });
        const todaySum = expenseUtil.summarize(todayLegs);

        // 月份面板与类型面板的数据：只在打开时算，别每次 load 都跑
        const isFiltered = filterUtil.active(filter);
        const filterText = isFiltered
            ? filterUtil.monthLabel(filter.month) + (filter.category !== 'all' ? ' · ' + categoryLabel(filter.category) : '')
            : '';
        const monthText = filter.month === 'all' ? '全部账单' : filterUtil.monthLabel(filter.month);
        const typeActive = filter.category !== 'all';

        // 提醒的是「记账」，不是催缴费；账上已经记了就不打扰
        const reminderCfg = recurring.reminderConfig(settings.reminder);
        const hit = recurring.reminderHit(reminderCfg, todayStr);
        const overdueTime = clockNow() >= reminderCfg.time;
        const dueNames = bills.filter(function (bill) {
            const status = recurring.billStatus(bill, todayStr);
            return status.key === 'due' || status.key === 'overdue';
        }).map(function (bill) {
            return bill.name;
        }).slice(0, 3);

        const reminder = {
            show: hit && todayLegs.length === 0,
            sub: recurring.cycleText(reminderCfg.cycle, reminderCfg.every) + ' ' + reminderCfg.time
                + (overdueTime ? ' · 已经过点，现在补上' : ' 提醒你'),
            billText: dueNames.length ? dueNames.join('、') + ' 这期也该记了' : '',
            todayCount: todayLegs.length,
        };

        // 自动补贴的状态：记到哪天、共几天，让用户知道它真的在跑
        const autoCfg = settings.autoSubsidy;
        let autoInfo = { on: false, text: '' };
        if (autoCfg.on && autoCfg.place) {
            let lastDate = '';
            let count = 0;
            legs.forEach(function (leg) {
                if (!leg.auto || leg.category !== 'subsidy') {
                    return;
                }
                count += 1;
                if (leg.date > lastDate) {
                    lastDate = leg.date;
                }
            });
            autoInfo = {
                on: true,
                text: '驻场补贴 ¥' + money.format(settings.subsidyPerDayCents) + ' / 天 · ' + autoCfg.place
                    + (count ? ' · 已自动记 ' + count + ' 天（到 ' + dateUtil.dayLabel(lastDate) + '）' : ''),
            };
        }

        this.setData({
            viewState: legs.length ? 'ready' : 'empty',
            docNo: now.getFullYear() + ' 年 ' + (now.getMonth() + 1) + ' 月',
            ownerText: ownerParts.length ? ownerParts.join(' · ') : '未填写报销人，去「我的」完善',
            place: place,
            streak: streak,
            routes: ledger.recentRoutes(legs, 5),
            groups: expenseUtil.groupByDate(shown),
            totals: expenseUtil.summarize(shown),
            todaySum: { totalText: todaySum.totalText, count: todaySum.count },
            monthText: monthText,
            typeActive: typeActive,
            typeText: typeActive ? categoryLabel(filter.category) : '全部类型',
            filterActive: isFiltered,
            filterText: filterText,
            pending: {
                totalText: pendingSum.totalText,
                count: pendingSum.count,
            },
            hasData: legs.length > 0,
            reminder: reminder,
            autoInfo: autoInfo,
        });
    },

    /* ---------------- 月份选择（支付宝账单那种底部弹层） ---------------- */

    /** 有数据的月份集合，用来把空月份置灰 */
    monthLookup() {
        const legs = store.legStore.list().data;
        const map = {};
        legs.forEach(function (leg) {
            const key = filterUtil.monthKey(leg.date);
            if (key) {
                map[key] = (map[key] || 0) + 1;
            }
        });
        return map;
    },

    /** 年 → 12 个格子 */
    monthCells(year, has) {
        const picked = this.data.filter.month;
        const cells = filterUtil.months.map(function (mm) {
            const key = year + '-' + mm;
            return {
                key: key,
                label: Number(mm) + ' 月',
                on: picked === key,
                count: has[key] || 0,
                empty: !has[key],
            };
        });
        return cells;
    },

    openMonthPanel() {
        const has = this.monthLookup();
        const years = Object.keys(has).map(function (key) {
            return Number(key.slice(0, 4));
        });
        const nowYear = new Date().getFullYear();
        let year = nowYear;
        if (this.data.filter.month !== 'all') {
            year = Number(this.data.filter.month.slice(0, 4));
        } else if (years.length) {
            // 「全部账单」状态打开时，默认停在最近有数据的那个月
            year = Math.max.apply(null, years.concat([nowYear]));
        }
        this.setData({
            monthPanel: {
                show: true,
                year: year,
                title: year + ' 年',
                cells: this.monthCells(year, has),
            },
        });
    },

    closeMonthPanel() {
        this.setData({ 'monthPanel.show': false });
    },

    shiftMonthYear(event) {
        const has = this.monthLookup();
        const delta = Number(event.currentTarget.dataset.delta) || 0;
        const year = this.data.monthPanel.year + delta;
        const years = Object.keys(has).map(function (key) {
            return Number(key.slice(0, 4));
        });
        const min = years.length ? Math.min.apply(null, years) : new Date().getFullYear();
        if (year < min || year > new Date().getFullYear()) {
            return;
        }
        this.setData({
            monthPanel: {
                show: true,
                year: year,
                title: year + ' 年',
                cells: this.monthCells(year, has),
            },
        });
    },

    pickMonth(event) {
        const key = event.currentTarget.dataset.key;
        if (!key) {
            return;
        }
        lastFilter = { month: key, category: this.data.filter.category };
        this.setData({
            'monthPanel.show': false,
            filter: { month: key, category: this.data.filter.category },
        });
        this.load();
    },

    pickAllMonths() {
        lastFilter = { month: 'all', category: this.data.filter.category };
        this.setData({
            'monthPanel.show': false,
            filter: { month: 'all', category: this.data.filter.category },
        });
        this.load();
    },

    /* ---------------- 类型筛选 ---------------- */

    openTypePanel() {
        const draft = this.data.filter.category;
        this.setData({
            typePanel: {
                show: true,
                draft: draft,
                cells: [{ key: 'all', label: '全部类型', on: draft === 'all' }].concat(
                    store.CATEGORIES.map(function (item) {
                        return { key: item.key, label: item.name, on: draft === item.key };
                    })
                ),
            },
        });
    },

    closeTypePanel() {
        this.setData({ 'typePanel.show': false });
    },

    pickTypeDraft(event) {
        const key = event.currentTarget.dataset.key;
        if (!key) {
            return;
        }
        this.setData({
            'typePanel.draft': key,
            'typePanel.cells': this.data.typePanel.cells.map(function (cell) {
                return { key: cell.key, label: cell.label, on: cell.key === key };
            }),
        });
    },

    applyTypePanel() {
        const key = this.data.typePanel.draft;
        lastFilter = { month: this.data.filter.month, category: key };
        this.setData({
            'typePanel.show': false,
            filter: { month: this.data.filter.month, category: key },
        });
        this.load();
    },

    /** 弹层里点「重置」：清掉所有筛选 */
    resetFilterPanel() {
        lastFilter = { month: 'all', category: 'all' };
        this.setData({
            'monthPanel.show': false,
            'typePanel.show': false,
            filter: { month: 'all', category: 'all' },
        });
        this.load();
    },

    /** 不再需要「点一下看全部」的入口，保留给空态用 */
    handleFilterReset() {
        this.resetFilterPanel();
    },

    handleAdd() {
        wx.navigateTo({ url: '/pages/entry/entry' });
    },

    handleQuick(event) {
        const category = event.currentTarget.dataset.category;
        wx.navigateTo({ url: '/pages/entry/entry?category=' + category });
    },

    handleEdit(event) {
        const id = event.currentTarget.dataset.id;
        if (!id) {
            return;
        }
        wx.navigateTo({ url: '/pages/entry/entry?id=' + id });
    },

    handleGoReports() {
        wx.switchTab({ url: '/pages/reports/reports' });
    },

    handleGoPeriod() {
        wx.navigateTo({ url: '/pages/period/period' });
    },

    handleRetry() {
        this.setData({ viewState: 'loading' });
        this.load();
    },
});

  };
  defs["utils/filter"] = function (module, exports, require) {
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

  };
  window.MP.runApp = function () {
    req("app");
  };
  window.MP.registrationName = "index";
  req("pages/index/index");
  window.MP.registrationName = null;
  window.MP.registrationName = "entry";
  req("pages/entry/entry");
  window.MP.registrationName = null;
  window.MP.registrationName = "reports";
  req("pages/reports/reports");
  window.MP.registrationName = null;
  window.MP.registrationName = "report";
  req("pages/report/report");
  window.MP.registrationName = null;
  window.MP.registrationName = "period";
  req("pages/period/period");
  window.MP.registrationName = null;
  window.MP.registrationName = "stats";
  req("pages/stats/stats");
  window.MP.registrationName = null;
  window.MP.registrationName = "settings";
  req("pages/settings/settings");
  window.MP.registrationName = null;
})();