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
