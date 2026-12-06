'use strict';

/**
 * 运行时：Page / App / 页面栈 / 导航栏 / tabbar
 *
 * 目标是把页面 JS 当成小程序原样执行：
 *   Page({ data, onLoad, onShow, ... })  →  实例化
 *   this.setData({...})                  →  合并 data + 重渲染
 *   wx.navigateTo / navigateBack / switchTab → 页面栈
 */

(function () {
    var MP = (window.MP = window.MP || {});

    MP.pageDefs = {};
    MP.registrationName = null;
    MP.stack = [];
    MP.app = null;
    MP.hostSeq = 0;

    var TAB_PAGES = ['index', 'reports', 'settings'];

    var TAB_ITEMS = [
        { name: 'index', text: '流水', icon: 'assets/tab-ledger.png', on: 'assets/tab-ledger-on.png' },
        { name: 'reports', text: '报销', icon: 'assets/tab-report.png', on: 'assets/tab-report-on.png' },
        { name: 'settings', text: '我的', icon: 'assets/tab-me.png', on: 'assets/tab-me-on.png' },
    ];

    var TITLES = {};
    var dom = {};

    function deepClone(value) {
        if (value === null || typeof value !== 'object') {
            return value;
        }
        if (Array.isArray(value)) {
            return value.map(deepClone);
        }
        var out = {};
        Object.keys(value).forEach(function (key) {
            out[key] = deepClone(value[key]);
        });
        return out;
    }

    /* ---------------- 注册 ---------------- */

    window.Page = function (def) {
        var name = MP.registrationName;
        if (!name) {
            throw new Error('Page() 在未标记页面名的情况下被调用');
        }
        MP.pageDefs[name] = def || {};
    };

    window.App = function (def) {
        MP.app = def || {};
        if (typeof def.onLaunch === 'function') {
            def.onLaunch.call(def, {});
        }
    };

    window.getApp = function () {
        return MP.app || {};
    };

    MP.registerTitles = function (map) {
        TITLES = map || {};
    };

    function parseQuery(str) {
        var out = {};
        if (!str) {
            return out;
        }
        str.split('&').forEach(function (pair) {
            if (!pair) {
                return;
            }
            var idx = pair.indexOf('=');
            var key = idx < 0 ? pair : pair.slice(0, idx);
            var val = idx < 0 ? '' : pair.slice(idx + 1);
            try {
                out[decodeURIComponent(key)] = decodeURIComponent(val);
            } catch (err) {
                out[key] = val;
            }
        });
        return out;
    }

    function splitUrl(url) {
        var raw = String(url || '').replace(/^\//, '');
        var q = raw.indexOf('?');
        var path = q < 0 ? raw : raw.slice(0, q);
        var query = q < 0 ? '' : raw.slice(q + 1);
        var name = path.split('/').filter(Boolean).pop() || path;
        return { name: name, query: parseQuery(query), raw: raw };
    }

    /* ---------------- 实例 ---------------- */

    function createInstance(name, query) {
        var def = MP.pageDefs[name];
        if (!def) {
            throw new Error('页面未注册：' + name + '（构建是否成功？）');
        }

        var inst = Object.create(null);
        Object.keys(def).forEach(function (key) {
            if (key !== 'data') {
                inst[key] = def[key];
            }
        });

        inst.data = deepClone(def.data || {});
        inst.__name = name;
        inst.__options = query || {};
        inst.__mounted = false;

        inst.setData = function (partial, callback) {
            if (!partial || typeof partial !== 'object') {
                if (typeof callback === 'function') {
                    callback();
                }
                return;
            }

            // 支持 'a.b' / 'a[0].b' 形式（本项目未使用，留作保险）
            Object.keys(partial).forEach(function (key) {
                if (key.indexOf('.') > 0 || key.indexOf('[') > 0) {
                    assignPath(inst.data, key, partial[key]);
                } else {
                    inst.data[key] = partial[key];
                }
            });

            if (inst.__mounted && inst.__renderer) {
                inst.__renderer.update(inst.__template);
            }
            if (typeof callback === 'function') {
                setTimeout(callback, 0);
            }
        };

        inst.__template = window.__TEMPLATES[name];
        if (!inst.__template) {
            throw new Error('页面模板缺失：' + name);
        }
        inst.__renderer = new MP.Renderer(inst);

        return inst;
    }

    function assignPath(root, path, value) {
        var keys = path.replace(/\[(\d+)\]/g, '.$1').split('.');
        var cursor = root;
        for (var i = 0; i < keys.length - 1; i += 1) {
            var k = keys[i];
            if (cursor[k] === null || typeof cursor[k] !== 'object') {
                cursor[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
            }
            cursor = cursor[k];
        }
        cursor[keys[keys.length - 1]] = value;
    }

    /* ---------------- 布局 ---------------- */

    function buildChrome() {
        dom.app = document.getElementById('app');
        dom.navbar = document.getElementById('navbar');
        dom.navTitle = document.getElementById('navbarTitle');
        dom.navBack = document.getElementById('navbarBack');
        dom.stage = document.getElementById('stage');
        dom.tabbar = document.getElementById('tabbar');

        dom.navBack.addEventListener('click', function () {
            MP.router.navigateBack();
        });
    }

    function buildTabbar() {
        dom.tabbar.textContent = '';
        TAB_ITEMS.forEach(function (item) {
            var btn = document.createElement('div');
            btn.className = 'tab-item';
            btn.dataset.page = item.name;

            var icon = document.createElement('img');
            icon.src = item.icon;
            icon.alt = '';
            // 不加这句浏览器就允许按住图标拖动（网页行为，小程序里没有）
            icon.setAttribute('draggable', 'false');
            icon.setAttribute('decoding', 'async');

            var label = document.createElement('span');
            label.textContent = item.text;

            btn.appendChild(icon);
            btn.appendChild(label);
            btn.addEventListener('click', function () {
                MP.router.switchTab(item.name);
            });

            dom.tabbar.appendChild(btn);
        });
    }

    function isTabPage(name) {
        return TAB_PAGES.indexOf(name) > -1;
    }

    function currentEntry() {
        return MP.stack[MP.stack.length - 1] || null;
    }

    function syncChrome() {
        var entry = currentEntry();
        var name = entry ? entry.name : 'index';
        var isTab = isTabPage(name);

        dom.navTitle.textContent = TITLES[name] || '差旅流水';
        dom.navBack.style.visibility = MP.stack.length > 1 && !isTab ? 'visible' : 'hidden';
        dom.tabbar.style.display = isTab ? '' : 'none';

        Array.prototype.forEach.call(dom.tabbar.children, function (child) {
            var on = child.dataset.page === name;
            child.classList.toggle('tab-item-on', on);
            var icon = child.querySelector('img');
            var item = TAB_ITEMS.filter(function (row) {
                return row.name === child.dataset.page;
            })[0];
            if (icon && item) {
                icon.src = on ? item.on : item.icon;
            }
        });

        MP.syncRpx();
    }

    MP.syncRpx = function () {
        var width = Math.min(window.innerWidth || 375, 480);
        document.documentElement.style.setProperty('--rpx', width / 750 + 'px');
        var host = dom.stage ? dom.stage.clientHeight : window.innerHeight;
        document.documentElement.style.setProperty('--host-h', host + 'px');
        document.documentElement.style.setProperty('--host-w', width + 'px');
        document.documentElement.style.setProperty('--app-h', window.innerHeight + 'px');
    };

    /* ---------------- 键盘避让 ----------------
       WKWebView 不会因为键盘缩小窗口，visualViewport 却会变小。
       两者的差值就是键盘实际盖住的高度，把它写成 --kb-h，
       #app 的高度跟着减，底部按钮条与正在输入的输入框就不会被埋掉。
       如果原生层已经把 WebView 缩了，这个差值接近 0，等于什么都没做。 */

    function keyboardHeight() {
        var vv = window.visualViewport;
        if (!vv) {
            return 0;
        }
        var inner = window.innerHeight || 0;
        var gap = Math.round(inner - vv.height);
        if (gap < 80) {
            return 0; // 地址栏收放、缩放抖动，不算键盘
        }
        var cap = Math.round(inner * 0.6); // 上限，避免异常值把页面压塌
        return gap > cap ? cap : gap;
    }

    function syncKeyboard() {
        var kb = keyboardHeight();
        document.documentElement.style.setProperty('--kb-h', kb + 'px');
        document.documentElement.classList.toggle('kb-open', kb > 0);
        return kb;
    }

    function isEditable(node) {
        if (!node || !node.tagName) {
            return false;
        }
        var tag = node.tagName.toLowerCase();
        return tag === 'input' || tag === 'textarea';
    }

    /** 把正在输入的控件滚进可见区（避开页内固定按钮条） */
    function revealFocused() {
        var el = document.activeElement;
        if (!isEditable(el)) {
            return;
        }
        var entry = currentEntry();
        var host = entry && entry.host;
        var scroller = entry && entry.scroller;
        if (!host || !scroller) {
            return;
        }

        var hostRect = host.getBoundingClientRect();
        var elRect = el.getBoundingClientRect();

        var bar = host.querySelector('.actions, .bottom-bar, .composer');
        var barH = bar ? bar.getBoundingClientRect().height : 0;

        var topLimit = hostRect.top + 8;
        var bottomLimit = hostRect.bottom - barH - 12;
        var slack = 12;

        if (elRect.bottom > bottomLimit) {
            scroller.scrollTop += elRect.bottom - bottomLimit + slack;
        } else if (elRect.top < topLimit) {
            scroller.scrollTop -= topLimit - elRect.top + slack;
        }
    }

    function setupKeyboard() {
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', function () {
                syncKeyboard();
                if (isEditable(document.activeElement)) {
                    setTimeout(revealFocused, 30);
                }
            });
            window.visualViewport.addEventListener('scroll', function () {
                syncKeyboard();
            });
        }

        document.addEventListener('focusin', function (event) {
            if (!isEditable(event.target)) {
                return;
            }
            // 键盘动画约 250~350ms，等它落位再量，早了量不准
            setTimeout(function () {
                syncKeyboard();
                revealFocused();
            }, 320);
            setTimeout(revealFocused, 620);
        });

        document.addEventListener('focusout', function () {
            setTimeout(syncKeyboard, 120);
        });

        syncKeyboard();
    }

    /* ---------------- 边缘右滑返回 ----------------
       iOS 的肌肉记忆：从屏幕左缘往右拖就退回上一页。
       WKWebView 默认不开这个手势，只能自己实现。
       只跟手拖动当前页容器，松手判断距离：够就滑出并返回，不够就弹回。 */

    var EDGE = 28; // 起点必须落在左缘这么窄的带子里
    var MIN_DX = 8; // 小于这个距离还不算手势，避免误伤点击

    function setupSwipeBack() {
        var drag = null;

        function canSwipeBack() {
            var entry = currentEntry();
            return !!entry && MP.stack.length > 1 && !isTabPage(entry.name);
        }

        dom.stage.addEventListener(
            'touchstart',
            function (event) {
                if (event.touches.length !== 1 || !canSwipeBack()) {
                    return;
                }
                var touch = event.touches[0];
                if (touch.clientX > EDGE) {
                    return;
                }
                drag = {
                    x: touch.clientX,
                    y: touch.clientY,
                    host: currentEntry().host,
                    width: dom.stage.clientWidth || window.innerWidth,
                    dx: 0,
                    moving: false,
                };
            },
            { passive: true }
        );

        dom.stage.addEventListener(
            'touchmove',
            function (event) {
                if (!drag) {
                    return;
                }
                var touch = event.touches[0];
                var dx = touch.clientX - drag.x;
                var dy = touch.clientY - drag.y;

                if (!drag.moving) {
                    // 纵向占优说明用户想滚列表，不抢
                    if (Math.abs(dy) > Math.abs(dx)) {
                        drag = null;
                        return;
                    }
                    if (dx < MIN_DX) {
                        if (dx < 0) {
                            drag = null;
                        }
                        return;
                    }
                    drag.moving = true;
                    drag.host.style.transition = 'none';
                }

                if (event.cancelable) {
                    event.preventDefault();
                }

                drag.dx = Math.max(0, dx);
                var shift = drag.dx > drag.width * 0.6 ? drag.width * 0.6 + (drag.dx - drag.width * 0.6) * 0.5 : drag.dx;
                drag.host.style.transform = 'translateX(' + Math.min(shift, drag.width) + 'px)';
            },
            { passive: false }
        );

        function finish() {
            if (!drag || !drag.moving) {
                drag = null;
                return;
            }
            var state = drag;
            drag = null;

            var commit = state.dx > Math.max(80, state.width * 0.28);
            state.host.style.transition = 'transform 0.24s cubic-bezier(.3,.9,.4,1)';
            state.host.style.transform = commit ? 'translateX(' + state.width + 'px)' : 'translateX(0px)';

            setTimeout(function () {
                state.host.style.transition = '';
                state.host.style.transform = '';
                // 强制一次重排：WKWebView 里清掉 transform 后，
                // 以它为包含块的 position:fixed 元素（底部按钮条）有时不会自己回到原位
                void state.host.offsetHeight;
                if (commit) {
                    MP.router.navigateBack();
                }
            }, 240);
        }

        dom.stage.addEventListener('touchend', finish, { passive: true });
        dom.stage.addEventListener('touchcancel', finish, { passive: true });
    }

    /* ---------------- 打开 / 关闭页面 ---------------- */

    /* ---------------- 切页保留滚动位置 ---------------- */

    // tab 页面在 Web 端是「销毁再重建」，滚动条自然会归零，
    // 用户从明细切回首页看到回到顶部，会以为数据被刷新了。
    // 这里按页面名记住上次的滚动位置，重建后补回去。
    var scrollMemo = {};

    function rememberScroll() {
        var entry = currentEntry();
        if (entry && entry.scroller) {
            scrollMemo[entry.name] = entry.scroller.scrollTop;
        }
    }

    function restoreScroll(entry) {
        var top = scrollMemo[entry.name] || 0;
        if (top <= 0 || !entry.scroller) {
            return;
        }
        var apply = function () {
            if (entry.scroller && entry.scroller.scrollTop !== top) {
                entry.scroller.scrollTop = top;
            }
        };
        // onShow 里的 setData 是异步渲染的，等两拍再补，避免被内容高度截断
        apply();
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(apply);
        }
        setTimeout(apply, 120);
    }

    function mountEntry(name, query) {
        var inst = createInstance(name, query);

        // 两层：host 负责「整页位移」（右滑跟手），scroller 负责「滚动内容」。
        // 不能合并成一层——一旦滚动容器自己被 transform，页内 position:fixed
        // 的按钮条会以它为包含块，跟着滚动偏移，看起来就是按钮跑到页面中间了。
        var host = document.createElement('div');
        host.className = 'page-' + name;
        host.dataset.host = String((MP.hostSeq += 1));

        var scroller = document.createElement('div');
        scroller.className = 'mp-scroll';
        host.appendChild(scroller);
        dom.stage.appendChild(host);

        var entry = { name: name, query: query, inst: inst, host: host, scroller: scroller };

        if (typeof inst.onLoad === 'function') {
            inst.onLoad.call(inst, query);
        }

        inst.__mounted = true;
        inst.__renderer.mount(inst.__template, scroller);
        if (typeof inst.onReady === 'function') {
            inst.onReady.call(inst);
        }

        if (typeof inst.onShow === 'function') {
            inst.onShow.call(inst);
        }

        return entry;
    }

    function unmountEntry(entry) {
        if (typeof entry.inst.onUnload === 'function') {
            entry.inst.onUnload.call(entry.inst);
        }
        if (entry.host && entry.host.parentNode) {
            entry.host.parentNode.removeChild(entry.host);
        }
        entry.inst.__mounted = false;
    }

    function hideAll() {
        Array.prototype.forEach.call(dom.stage.children, function (child) {
            child.style.display = 'none';
        });
    }

    MP.router = {
        navigateTo: function (url) {
            var target = splitUrl(url);
            var prev = currentEntry();
            if (prev && typeof prev.inst.onHide === 'function') {
                prev.inst.onHide.call(prev.inst);
            }

            hideAll();
            var entry = mountEntry(target.name, target.query);
            MP.stack.push(entry);
            syncChrome();

            return true;
        },

        navigateBack: function (delta) {
            var step = delta || 1;
            for (var i = 0; i < step; i += 1) {
                if (MP.stack.length <= 1) {
                    break;
                }
                unmountEntry(MP.stack.pop());
            }
            hideAll();
            var entry = currentEntry();
            if (entry) {
                entry.host.style.display = '';
                if (typeof entry.inst.onShow === 'function') {
                    entry.inst.onShow.call(entry.inst);
                }
            }
            syncChrome();
        },

        switchTab: function (url) {
            var target = splitUrl(url);
            var prev = currentEntry();
            rememberScroll();
            if (prev && prev.name === target.name) {
                // 点的是自己，滚回顶部才算有反馈
                scrollMemo[target.name] = 0;
            }
            if (prev && typeof prev.inst.onHide === 'function') {
                prev.inst.onHide.call(prev.inst);
            }
            while (MP.stack.length) {
                unmountEntry(MP.stack.pop());
            }
            hideAll();
            var entry = mountEntry(target.name, target.query);
            MP.stack.push(entry);
            syncChrome();
            restoreScroll(entry);
        },

        reLaunch: function (url) {
            var target = splitUrl(url);
            while (MP.stack.length) {
                unmountEntry(MP.stack.pop());
            }
            hideAll();
            var entry = mountEntry(target.name, target.query);
            MP.stack.push(entry);
            syncChrome();
        },
    };

    /* ---------------- 启动 ---------------- */

    MP.boot = function () {
        buildChrome();
        buildTabbar();
        setupKeyboard();
        setupSwipeBack();

        var start = splitUrl(MP.startUrl || 'index');
        var entry = mountEntry(start.name, start.query);
        MP.stack.push(entry);
        syncChrome();

        window.addEventListener('resize', function () {
            MP.syncRpx();
        });
        window.addEventListener('orientationchange', function () {
            setTimeout(MP.syncRpx, 120);
        });

        document.body.classList.remove('booting');
    };

    MP.resetScroll = function () {
        dom.stage.scrollTop = 0;
    };
})();
