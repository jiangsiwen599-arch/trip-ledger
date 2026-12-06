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
