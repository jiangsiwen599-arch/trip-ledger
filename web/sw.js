/* 由 tools/build_web.js 生成，请勿直接编辑 */
const VERSION = 'v-c7843ceff7';
const ASSETS = [
    "./index.html",
    "./manifest.webmanifest",
    "./runtime/shell.css",
    "./runtime/render.js",
    "./runtime/wxapi.js",
    "./runtime/runtime.js",
    "./runtime/boot.js",
    "./gen/app.css",
    "./gen/pages.js",
    "./gen/templates.js",
    "./gen/meta.js",
    "./assets/icon-180.png",
    "./assets/icon-192.png",
    "./assets/icon-512.png",
    "./assets/tab-ledger.png",
    "./assets/tab-ledger-on.png",
    "./assets/tab-report.png",
    "./assets/tab-report-on.png",
    "./assets/tab-me.png",
    "./assets/tab-me-on.png"
];

// 部署环境要求所有请求带 sharecode，从自身 URL 上取到再拼给每个资源；
// 单个资源失败不阻塞安装，避免一个 403 就让整套离线能力报废。
const QUERY = self.location.search || '';
const ASSET_URLS = ASSETS.map(function (url) { return url + QUERY; });

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(VERSION).then(function (cache) {
            return Promise.all(ASSET_URLS.map(function (url) {
                return cache.add(url).catch(function () { return null; });
            }));
        }).then(function () {
            return self.skipWaiting();
        })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(keys.filter(function (key) { return key !== VERSION; }).map(function (key) {
                return caches.delete(key);
            }));
        }).then(function () { return self.clients.claim(); })
    );
});

self.addEventListener('fetch', function (event) {
    if (event.request.method !== 'GET') { return; }
    var url = new URL(event.request.url);
    if (url.origin !== self.location.origin) { return; }

    event.respondWith(
        caches.match(event.request, { ignoreSearch: true }).then(function (hit) {
            if (hit) { return hit; }
            return fetch(event.request).then(function (response) {
                if (response && response.status === 200 && response.type === 'basic') {
                    var copy = response.clone();
                    caches.open(VERSION).then(function (cache) { cache.put(event.request, copy); });
                }
                return response;
            }).catch(function () {
                return caches.match('./index.html');
            });
        })
    );
});
