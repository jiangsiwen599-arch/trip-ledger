'use strict';

/**
 * 启动流程
 *
 * 先把存储读进内存（业务代码用的是同步的 getStorageSync），
 * 再挂页面。顺序不能反，否则首屏会读到空数据。
 */

(function () {
    var MP = window.MP;

    function fail(message, detail) {
        var box = document.createElement('div');
        box.style.cssText =
            'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
            'padding:32px;text-align:center;font-size:15px;line-height:1.6;color:#3c3c43;background:#f2f2f7;z-index:9999';
        box.innerHTML =
            '<div style="font-size:17px;font-weight:600;margin-bottom:8px">打不开</div>' +
            '<div style="color:rgba(60,60,67,0.6)">' +
            message +
            '</div>' +
            (detail
                ? '<div style="margin-top:14px;font-size:12px;color:rgba(60,60,67,0.4);word-break:break-all">' +
                  detail +
                  '</div>'
                : '');
        document.body.appendChild(box);
        document.body.classList.remove('booting');
    }

    function start() {
        try {
            MP.registerTitles(window.__TITLES || {});
            MP.startUrl = window.__START_PAGE || 'index';

            // App 的 onLaunch 要等存储就绪再跑：
            // 它里面会读设置（补贴标准、提醒配置），早了只会读到空档。
            if (typeof MP.runApp === 'function') {
                MP.runApp();
            }

            MP.boot();
        } catch (err) {
            console.error(err);
            fail('页面初始化失败。', String(err && err.message ? err.message : err));
        }
    }

    MP.storage
        .init()
        .then(start)
        .catch(function (err) {
            console.error('[boot] 存储初始化失败', err);
            fail('本机存储不可用，可能是浏览器限制。', String(err));
        });

    // 离线缓存。注册失败不影响使用，只是断网后打不开。
    // 托管环境用 ?sharecode=xxx 做访问控制，Service Worker 得带上同一个参数。
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', function () {
            var query = window.location.search || '';
            navigator.serviceWorker.register('sw.js' + query).catch(function (err) {
                console.warn('[boot] Service Worker 注册失败', err);
            });
        });
    }
})();
