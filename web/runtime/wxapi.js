'use strict';

/**
 * wx.* 适配层
 *
 * 把小程序 API 映射到浏览器能力。原则：能真做到的才报 success，
 * 做不到的（如 Web 里没有"写入相册"）走分享/长按保存，并如实告知。
 *
 * 存储：内存 Map + IndexedDB。不用 localStorage 是因为票据照片以 base64
 * 存盘，几十张就会撞上 5MB 上限；IndexedDB 配额在 Safari 上约 1GB。
 * 为了不改业务代码（wx.getStorageSync 是同步的），启动时把全量数据读进内存。
 */

(function () {
    var MP = (window.MP = window.MP || {});

    /* ================= 存储 ================= */

    var DB_NAME = 'trip-ledger-db';
    var STORE_NAME = 'kv';
    var mem = new Map();
    var dirty = new Map();
    var dbPromise = null;
    var flushTimer = null;
    var storageReady = false;

    function openDB() {
        if (dbPromise) {
            return dbPromise;
        }
        dbPromise = new Promise(function (resolve, reject) {
            if (!window.indexedDB) {
                reject(new Error('no-indexeddb'));
                return;
            }
            var req = window.indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = function () {
                var db = req.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME);
                }
            };
            req.onsuccess = function () {
                resolve(req.result);
            };
            req.onerror = function () {
                reject(req.error || new Error('idb-open-failed'));
            };
        });
        return dbPromise;
    }

    function loadAll() {
        return openDB().then(function (db) {
            return new Promise(function (resolve, reject) {
                var tx = db.transaction(STORE_NAME, 'readonly');
                var store = tx.objectStore(STORE_NAME);
                var req = store.openCursor();
                req.onsuccess = function () {
                    var cursor = req.result;
                    if (cursor) {
                        mem.set(cursor.key, cursor.value);
                        cursor.continue();
                    }
                };
                req.onerror = function () {
                    reject(req.error || new Error('idb-read-failed'));
                };
                tx.oncomplete = function () {
                    resolve();
                };
            });
        });
    }

    function flush() {
        flushTimer = null;
        if (!dirty.size) {
            return;
        }
        var batch = [];
        dirty.forEach(function (value, key) {
            batch.push([key, value]);
        });
        dirty.clear();

        openDB()
            .then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readwrite');
                var store = tx.objectStore(STORE_NAME);
                batch.forEach(function (pair) {
                    if (pair[1] === undefined) {
                        store.delete(pair[0]);
                    } else {
                        store.put(pair[1], pair[0]);
                    }
                });
            })
            .catch(function (err) {
                console.error('[storage] 写入失败，数据留在队列', err);
                batch.forEach(function (pair) {
                    if (!dirty.has(pair[0])) {
                        dirty.set(pair[0], pair[1]);
                    }
                });
            });
    }

    function scheduleFlush() {
        if (flushTimer) {
            return;
        }
        flushTimer = setTimeout(flush, 30);
    }

    function cloneValue(value) {
        if (value === null || typeof value !== 'object') {
            return value;
        }
        if (typeof window.structuredClone === 'function') {
            try {
                return window.structuredClone(value);
            } catch (err) {
                /* 含不可克隆内容，退回 JSON */
            }
        }
        try {
            return JSON.parse(JSON.stringify(value));
        } catch (err) {
            return value;
        }
    }

    MP.storage = {
        init: function () {
            return loadAll()
                .then(function () {
                    storageReady = true;
                })
                .catch(function (err) {
                    console.warn('[storage] IndexedDB 不可用，退回 localStorage', err);
                    storageReady = true;
                    try {
                        for (var i = 0; i < window.localStorage.length; i += 1) {
                            var key = window.localStorage.key(i);
                            try {
                                mem.set(key, JSON.parse(window.localStorage.getItem(key)));
                            } catch (e) {
                                /* 忽略损坏项 */
                            }
                        }
                    } catch (e) {
                        /* 隐私模式下 localStorage 也可能抛错 */
                    }
                });
        },
        get: function (key) {
            return mem.has(key) ? cloneValue(mem.get(key)) : '';
        },
        set: function (key, value) {
            mem.set(key, cloneValue(value));
            if (!dbPromise) {
                try {
                    window.localStorage.setItem(key, JSON.stringify(value));
                } catch (err) {
                    console.error('[storage] localStorage 写入失败', err);
                    throw err;
                }
                return;
            }
            dirty.set(key, cloneValue(value));
            scheduleFlush();
        },
        remove: function (key) {
            mem.delete(key);
            if (!dbPromise) {
                try {
                    window.localStorage.removeItem(key);
                } catch (err) {
                    /* 忽略 */
                }
                return;
            }
            dirty.set(key, undefined);
            scheduleFlush();
        },
        info: function () {
            var keys = [];
            var bytes = 0;
            mem.forEach(function (value, key) {
                keys.push(key);
                try {
                    bytes += JSON.stringify(value).length;
                } catch (err) {
                    /* 忽略 */
                }
            });
            return {
                keys: keys,
                currentSize: Math.ceil(bytes / 1024),
                limitSize: 1048576,
            };
        },
        flushNow: flush,
    };

    // 页面隐藏/关闭前尽量落盘
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') {
            flush();
        }
    });
    window.addEventListener('pagehide', flush);

    /* ================= UI 小组件 ================= */

    function el(tag, cls, text) {
        var node = document.createElement(tag);
        if (cls) {
            node.className = cls;
        }
        if (text !== undefined) {
            node.textContent = text;
        }
        return node;
    }

    var toastNode = null;
    var toastTimer = null;

    function showToast(options) {
        var text = (options && options.title) || '';
        var duration = (options && options.duration) || 1600;

        if (!toastNode) {
            toastNode = el('div', 'mp-toast');
            document.body.appendChild(toastNode);
        }
        toastNode.textContent = text;
        toastNode.classList.add('mp-toast-on');

        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            toastNode.classList.remove('mp-toast-on');
        }, duration);

        if (options && typeof options.success === 'function') {
            options.success();
        }
        if (options && typeof options.complete === 'function') {
            options.complete();
        }
    }

    var lightbox = null;

    function buildLightbox() {
        if (lightbox) {
            return lightbox;
        }
        lightbox = el('div', 'mp-lightbox');
        lightbox.addEventListener('click', function () {
            lightbox.classList.remove('mp-lightbox-on');
        });
        var img = el('img', 'mp-lightbox-img');
        lightbox.appendChild(img);
        document.body.appendChild(lightbox);
        return lightbox;
    }

    function previewImage(options) {
        var urls = (options && options.urls) || [];
        var current = (options && options.current) || urls[0];
        if (!urls.length) {
            return;
        }

        var index = Math.max(0, urls.indexOf(current));
        var box = buildLightbox();
        var img = box.querySelector('img');
        var counter = box.querySelector('.mp-lightbox-count');
        if (!counter) {
            counter = el('div', 'mp-lightbox-count');
            box.appendChild(counter);
        }

        function paint() {
            img.src = urls[index];
            counter.textContent = urls.length > 1 ? index + 1 + ' / ' + urls.length : '';
        }

        img.onclick = function (event) {
            event.stopPropagation();
            if (urls.length > 1) {
                index = (index + 1) % urls.length;
                paint();
            }
        };

        paint();
        box.classList.add('mp-lightbox-on');
    }

    /* ================= 剪贴板 ================= */

    function setClipboardData(options) {
        var text = (options && options.data) || '';
        var done = function () {
            showToast({ title: '已复制' });
            if (options && options.success) {
                options.success({ data: text });
            }
            if (options && options.complete) {
                options.complete();
            }
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(function () {
                legacyCopy(text, done, options);
            });
            return;
        }
        legacyCopy(text, done, options);
    }

    function legacyCopy(text, done, options) {
        try {
            var area = document.createElement('textarea');
            area.value = text;
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            document.execCommand('copy');
            document.body.removeChild(area);
            done();
        } catch (err) {
            showToast({ title: '复制失败，请长按选择' });
            if (options && options.fail) {
                options.fail({ errMsg: 'copy-failed' });
            }
        }
    }

    function getClipboardData(options) {
        if (!navigator.clipboard || !navigator.clipboard.readText) {
            showToast({ title: '当前环境不支持读取剪贴板' });
            if (options && options.fail) {
                options.fail({ errMsg: 'unsupported' });
            }
            return;
        }
        navigator.clipboard
            .readText()
            .then(function (text) {
                if (options && options.success) {
                    options.success({ data: text || '' });
                }
            })
            .catch(function (err) {
                showToast({ title: '读取剪贴板被拒绝' });
                if (options && options.fail) {
                    options.fail({ errMsg: String(err) });
                }
            });
    }

    /* ================= 图片 ================= */

    function chooseMedia(options) {
        var count = (options && options.count) || 1;
        var input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.multiple = count > 1;
        input.style.display = 'none';
        document.body.appendChild(input);

        var finished = false;

        input.addEventListener('change', function () {
            finished = true;
            var files = Array.prototype.slice.call(input.files || []).slice(0, count);
            var tempFiles = files.map(function (file) {
                return {
                    tempFilePath: URL.createObjectURL(file),
                    size: file.size,
                    fileType: 'image',
                };
            });
            document.body.removeChild(input);
            if (!tempFiles.length) {
                if (options && options.fail) {
                    options.fail({ errMsg: 'chooseMedia:fail cancel' });
                }
                return;
            }
            if (options && options.success) {
                options.success({ tempFiles: tempFiles, type: 'image' });
            }
            if (options && options.complete) {
                options.complete();
            }
        });

        // iOS 上取消选择不会触发 change，用焦点回归兜底
        window.addEventListener(
            'focus',
            function () {
                setTimeout(function () {
                    if (!finished && input.parentNode) {
                        document.body.removeChild(input);
                        if (options && options.fail) {
                            options.fail({ errMsg: 'chooseMedia:fail cancel' });
                        }
                    }
                }, 800);
            },
            { once: true }
        );

        input.click();
    }

    function compressImage(options) {
        var src = (options && options.src) || '';
        var maxWidth = (options && options.compressedWidth) || 720;
        var quality = ((options && options.quality) || 80) / 100;

        var img = new Image();
        img.onload = function () {
            var scale = Math.min(1, maxWidth / img.naturalWidth);
            var w = Math.max(1, Math.round(img.naturalWidth * scale));
            var h = Math.max(1, Math.round(img.naturalHeight * scale));

            var canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);

            canvas.toBlob(
                function (blob) {
                    if (!blob) {
                        if (options && options.fail) {
                            options.fail({ errMsg: 'compressImage:fail' });
                        }
                        return;
                    }
                    if (options && options.success) {
                        options.success({ tempFilePath: URL.createObjectURL(blob) });
                    }
                    if (options && options.complete) {
                        options.complete();
                    }
                },
                'image/jpeg',
                quality
            );
        };
        img.onerror = function () {
            if (options && options.fail) {
                options.fail({ errMsg: 'compressImage:fail load' });
            }
        };
        img.src = src;
    }

    function readFileAsBase64(options) {
        var path = options && options.filePath;
        if (!path) {
            if (options && options.fail) {
                options.fail({ errMsg: 'readFile:fail no path' });
            }
            return;
        }
        fetch(path)
            .then(function (res) {
                return res.arrayBuffer();
            })
            .then(function (buffer) {
                var bytes = new Uint8Array(buffer);
                var binary = '';
                var chunk = 0x8000;
                for (var i = 0; i < bytes.length; i += chunk) {
                    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
                }
                if (options && options.success) {
                    options.success({ data: btoa(binary) });
                }
                if (options && options.complete) {
                    options.complete();
                }
            })
            .catch(function (err) {
                if (options && options.fail) {
                    options.fail({ errMsg: String(err) });
                }
            });
    }

    function getFileSystemManager() {
        return {
            readFile: readFileAsBase64,
        };
    }

    /* ================= 画布 ================= */

    function createSelectorQuery() {
        var selects = [];

        var query = {
            select: function (selector) {
                var item = { selector: selector, fields: null, rect: false };
                selects.push(item);
                var node = {
                    fields: function (opts) {
                        item.fields = opts || {};
                        return query;
                    },
                    boundingClientRect: function (cb) {
                        item.rect = true;
                        item.rectCb = cb;
                        return query;
                    },
                };
                return node;
            },
            selectAll: function (selector) {
                return query.select(selector);
            },
            exec: function (callback) {
                var results = selects.map(function (item) {
                    var target = document.querySelector(item.selector);
                    if (!target) {
                        return null;
                    }
                    if (item.rect) {
                        return target.getBoundingClientRect();
                    }
                    var out = {};
                    if (item.fields && item.fields.node) {
                        out.node = target;
                    }
                    if (item.fields && (item.fields.size || item.fields.rect)) {
                        var box = target.getBoundingClientRect();
                        out.width = box.width;
                        out.height = box.height;
                        out.left = box.left;
                        out.top = box.top;
                    }
                    if (item.fields && item.fields.id) {
                        out.id = target.id;
                    }
                    return out;
                });
                if (typeof callback === 'function') {
                    callback(results);
                }
            },
        };

        return query;
    }

    function canvasToTempFilePath(options) {
        var src = options && options.canvas;
        if (!src) {
            if (options && options.fail) {
                options.fail({ errMsg: 'canvasToTempFilePath:fail no canvas' });
            }
            return;
        }

        var sx = options.x || 0;
        var sy = options.y || 0;
        var sw = options.width || src.width;
        var sh = options.height || src.height;

        var target = src;
        if (sx !== 0 || sy !== 0 || sw !== src.width || sh !== src.height) {
            target = document.createElement('canvas');
            target.width = sw;
            target.height = sh;
            target.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
        }

        target.toBlob(
            function (blob) {
                if (!blob) {
                    if (options && options.fail) {
                        options.fail({ errMsg: 'export-failed' });
                    }
                    return;
                }
                var url = URL.createObjectURL(blob);
                if (options && options.success) {
                    options.success({ tempFilePath: url });
                }
                if (options && options.complete) {
                    options.complete();
                }
            },
            'image/png',
            1
        );
    }

    /* ================= 保存图片 ================= */

    function saveImageToPhotosAlbum(options) {
        var path = options && options.filePath;
        if (!path) {
            if (options && options.fail) {
                options.fail({ errMsg: 'save:fail no path' });
            }
            return;
        }

        fetch(path)
            .then(function (res) {
                return res.blob();
            })
            .then(function (blob) {
                var file = new File([blob], 'trip-report-' + Date.now() + '.png', { type: blob.type || 'image/png' });

                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    return navigator
                        .share({ files: [file] })
                        .then(function () {
                            if (options && options.success) {
                                options.success({});
                            }
                        })
                        .catch(function (err) {
                            var msg = String(err && err.name);
                            if (msg === 'AbortError') {
                                // 用户取消分享，按失败处理，让页面给出引导
                                if (options && options.fail) {
                                    options.fail({ errMsg: 'save:fail cancel' });
                                }
                                return;
                            }
                            openInNewTab(path);
                            if (options && options.success) {
                                options.success({});
                            }
                        });
                }

                openInNewTab(path);
                if (options && options.success) {
                    options.success({});
                }
                return null;
            })
            .catch(function (err) {
                if (options && options.fail) {
                    options.fail({ errMsg: String(err) });
                }
            });
    }

    function openInNewTab(path) {
        var link = document.createElement('a');
        link.href = path;
        link.target = '_blank';
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        setTimeout(function () {
            document.body.removeChild(link);
        }, 0);
        showToast({ title: '长按图片可保存到相册', duration: 2400 });
    }

    /* ================= 组装 wx ================= */

    window.wx = {
        getStorageSync: function (key) {
            return MP.storage.get(key);
        },
        setStorageSync: function (key, value) {
            MP.storage.set(key, value);
        },
        removeStorageSync: function (key) {
            MP.storage.remove(key);
        },
        getStorageInfoSync: function () {
            return MP.storage.info();
        },

        showToast: showToast,
        previewImage: previewImage,
        setClipboardData: setClipboardData,
        getClipboardData: getClipboardData,
        chooseMedia: chooseMedia,
        compressImage: compressImage,
        getFileSystemManager: getFileSystemManager,
        createSelectorQuery: createSelectorQuery,
        canvasToTempFilePath: canvasToTempFilePath,
        saveImageToPhotosAlbum: saveImageToPhotosAlbum,

        navigateTo: function (options) {
            MP.router.navigateTo(options && options.url);
            if (options && options.success) {
                options.success({});
            }
        },
        navigateBack: function (options) {
            MP.router.navigateBack(options && options.delta);
            if (options && options.success) {
                options.success({});
            }
        },
        switchTab: function (options) {
            MP.router.switchTab(options && options.url);
            if (options && options.success) {
                options.success({});
            }
        },
        redirectTo: function (options) {
            MP.router.reLaunch(options && options.url);
        },
        reLaunch: function (options) {
            MP.router.reLaunch(options && options.url);
        },

        stopPullDownRefresh: function () {},
        startPullDownRefresh: function () {},

        openSetting: function (options) {
            showToast({ title: '浏览器里没有该设置项' });
            if (options && options.success) {
                options.success({});
            }
        },

        showLoading: function (options) {
            showToast({ title: (options && options.title) || '处理中', duration: 60000 });
        },
        hideLoading: function () {
            if (toastNode) {
                toastNode.classList.remove('mp-toast-on');
            }
        },

        getSystemInfoSync: function () {
            return {
                pixelRatio: window.devicePixelRatio || 2,
                windowWidth: window.innerWidth,
                windowHeight: window.innerHeight,
                platform: 'web',
            };
        },
    };
})();
