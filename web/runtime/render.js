'use strict';

/**
 * WXML 渲染层
 *
 * 把构建期生成的 AST 变成真实 DOM，并负责数据绑定。
 * 只实现本项目实际用到的语法：wx:if / wx:elif / wx:else / wx:for / wx:key，
 * bindtap / catchtap / bindinput / bindblur，{{ }} 插值。
 *
 * 标签映射刻意保持同名（view / text 不换成 div / span），
 * 这样 app.wxss 里的 `view, text { box-sizing }` 等全局规则无需修改即可生效。
 *
 * 关键设计：按「模板路径」复用已有 DOM 节点。
 * 每次 setData 都重建整棵树的话，正在输入的 input 会被替换掉，
 * 打一个字就丢焦点、丢光标，中文输入法还会被打断。
 */

(function () {
    var MP = (window.MP = window.MP || {});

    var MUSTACHE = /\{\{([\s\S]*?)\}\}/g;
    var compiledCache = new Map();
    var fnCache = new Map();

    /* ---------------- 表达式 ---------------- */

    function compileExpr(expr) {
        var fn = fnCache.get(expr);
        if (!fn) {
            try {
                // with 保证 {{ x }} 里的变量直接从 data 作用域取，和 WXML 语义一致
                fn = new Function('$s', 'with ($s) { return (' + expr + '); }');
            } catch (err) {
                fn = function () {
                    return '';
                };
            }
            fnCache.set(expr, fn);
        }
        return fn;
    }

    function evalExpr(expr, scope) {
        try {
            return compileExpr(expr)(scope);
        } catch (err) {
            return '';
        }
    }

    function compileValue(raw) {
        if (typeof raw !== 'string') {
            return { single: false, parts: [], raw: '' };
        }
        var cached = compiledCache.get(raw);
        if (cached) {
            return cached;
        }

        var parts = [];
        var last = 0;
        var count = 0;
        var m;
        MUSTACHE.lastIndex = 0;
        while ((m = MUSTACHE.exec(raw))) {
            if (m.index > last) {
                parts.push({ t: 's', v: raw.slice(last, m.index) });
            }
            parts.push({ t: 'e', v: m[1] });
            last = m.index + m[0].length;
            count += 1;
        }
        if (last < raw.length) {
            parts.push({ t: 's', v: raw.slice(last) });
        }

        var result = {
            single: count === 1 && parts.length === 1 && parts[0].t === 'e',
            parts: parts,
            raw: raw,
        };
        compiledCache.set(raw, result);
        return result;
    }

    function toText(value) {
        if (value === null || value === undefined) {
            return '';
        }
        if (value === false) {
            return 'false';
        }
        return String(value);
    }

    function evalValue(raw, scope) {
        var compiled = compileValue(raw);
        if (!compiled.parts.length) {
            return raw;
        }
        if (compiled.single) {
            return evalExpr(compiled.parts[0].v, scope);
        }
        return evalString(raw, scope);
    }

    function evalString(raw, scope) {
        var compiled = compileValue(raw);
        if (!compiled.parts.length) {
            return raw || '';
        }
        var out = '';
        compiled.parts.forEach(function (part) {
            out += part.t === 's' ? part.v : toText(evalExpr(part.v, scope));
        });
        return out;
    }

    /* ---------------- 作用域 ---------------- */

    function childScope(parent, extra) {
        var scope = Object.create(parent || null);
        if (extra) {
            Object.keys(extra).forEach(function (key) {
                scope[key] = extra[key];
            });
        }
        return scope;
    }

    /* ---------------- 样式 ---------------- */

    /** WXML 内联 style 里的 rpx 也要转换（构建期只能处理 wxss） */
    function convertInlineStyle(text) {
        return String(text).replace(/(-?\d*\.?\d+)rpx/g, function (whole, num) {
            return 'calc(var(--rpx) * ' + num + ')';
        });
    }

    /* ---------------- 常量表 ---------------- */

    var TAG_MAP = {
        image: 'img',
        block: null,
        // 小程序里 scroll-view 是独立组件，网页用可滚动的 div 顶上
        'scroll-view': 'div',
    };

    var BOOL_PROPS = { disabled: 1, checked: 1, readonly: 1 };

    // 小程序专有属性，Web 端没有对应行为，直接忽略（否则会变成无意义的 HTML 属性）
    var IGNORE_ATTRS = {
        'placeholder-class': 1,
        'placeholder-style': 1,
        'cursor-spacing': 1,
        'confirm-type': 1,
        'confirm-hold': 1,
        'adjust-position': 1,
        'always-embed': 1,
        'auto-focus': 1,
        'hold-keyboard': 1,
        'show-confirm-bar': 1,
        'selection-start': 1,
        'selection-end': 1,
        'canvas-id': 1,
        'hover-class': 1,
        'hover-start-time': 1,
        'hover-stay-time': 1,
        'enable-flex': 1,
        'scroll-top': 1,
    };

    var EVENT_MAP = {
        bindtap: 'click',
        catchtap: 'click',
        bindinput: 'input',
        catchinput: 'input',
        bindblur: 'blur',
        catchblur: 'blur',
        bindfocus: 'focus',
        bindchange: 'change',
        catchchange: 'change',
        bindlongpress: 'contextmenu',
        bindconfirm: 'keydown',
        bindsubmit: 'submit',
    };

    function makeTarget(el) {
        return {
            id: el.id || '',
            dataset: el.dataset,
            offsetLeft: el.offsetLeft,
            offsetTop: el.offsetTop,
        };
    }

    function wrapEvent(native, el, type) {
        var target = native.target || el;
        return {
            type: type === 'click' ? 'tap' : type,
            timeStamp: native.timeStamp || Date.now(),
            currentTarget: makeTarget(el),
            target: makeTarget(target),
            detail: {
                value: target && 'value' in target ? target.value : undefined,
            },
            touches: native.touches || [],
            preventDefault: function () {
                native.preventDefault();
            },
            stopPropagation: function () {
                native.stopPropagation();
            },
        };
    }

    function truthy(value) {
        if (Array.isArray(value)) {
            return value.length > 0;
        }
        return !!value;
    }

    /* ---------------- 渲染器 ---------------- */

    function Renderer(instance) {
        this.instance = instance;
        this.container = null;
        this.cache = new Map();
        this.prevCache = new Map();
        this.composing = false;
    }

    Renderer.prototype.mount = function (ast, container) {
        this.container = container;
        this.update(ast);
    };

    Renderer.prototype.update = function (ast) {
        this.prevCache = this.cache;
        this.cache = new Map();

        var container = this.container;
        if (!container) {
            return;
        }

        // 渲染阶段只收集目标子节点序列，不碰真实 DOM；
        // 统一 patch 时位置没变的节点一律不移动 ——
        // 移动已存在的节点等于先移除再插入，正在输入的 input 会因此失焦。
        container.__mpKids = [];
        this.renderChildren(ast[1] || [], this.instance.data, container, '');

        // 滚动位置要手动保住：节点增删会让 scrollTop 跳
        var scrollTop = container.scrollTop;
        patch(container);
        if (scrollTop) {
            container.scrollTop = scrollTop;
        }

        this.prevCache = new Map();
    };

    function patch(parent) {
        var target = parent.__mpKids;
        if (!target) {
            return;
        }

        var ref = parent.firstChild;
        for (var i = 0; i < target.length; i += 1) {
            var node = target[i];
            if (node === ref) {
                ref = ref.nextSibling;
            } else {
                parent.insertBefore(node, ref);
            }
        }

        while (ref) {
            var next = ref.nextSibling;
            parent.removeChild(ref);
            ref = next;
        }

        for (var j = 0; j < target.length; j += 1) {
            if (target[j].nodeType === 1 && target[j].__mpKids) {
                patch(target[j]);
            }
        }
    }

    Renderer.prototype.renderChildren = function (children, scope, parent, parentPath) {
        var self = this;
        var chainActive = false;
        var chainHit = false;

        children.forEach(function (node, index) {
            var path = parentPath + '/' + index;

            if (node[0] === 't') {
                chainActive = false;
                self.renderText(node[1], scope, parent, path);
                return;
            }

            var tag = node[1];
            var attrs = node[2] || {};
            var kids = node[3] || {};

            if (Object.prototype.hasOwnProperty.call(attrs, 'wx:if')) {
                chainActive = true;
                chainHit = truthy(evalValue(attrs['wx:if'], scope));
                if (!chainHit) {
                    return;
                }
            } else if (Object.prototype.hasOwnProperty.call(attrs, 'wx:elif')) {
                if (!chainActive || chainHit) {
                    return;
                }
                chainHit = truthy(evalValue(attrs['wx:elif'], scope));
                if (!chainHit) {
                    return;
                }
            } else if (Object.prototype.hasOwnProperty.call(attrs, 'wx:else')) {
                var hit = chainHit;
                chainActive = false;
                chainHit = false;
                if (hit) {
                    return;
                }
            } else {
                chainActive = false;
            }

            if (Object.prototype.hasOwnProperty.call(attrs, 'wx:for')) {
                var list = evalValue(attrs['wx:for'], scope);
                var itemName = attrs['wx:for-item'] || 'item';
                var indexName = attrs['wx:for-index'] || 'index';

                if (typeof list === 'number') {
                    var nums = [];
                    for (var k = 0; k < list; k += 1) {
                        nums.push(k);
                    }
                    list = nums;
                }
                if (typeof list === 'string') {
                    list = list.split('');
                }
                if (!list || list.length === undefined) {
                    list = [];
                }

                for (var i = 0; i < list.length; i += 1) {
                    var extra = {};
                    extra[itemName] = list[i];
                    extra[indexName] = i;
                    self.renderElement(tag, attrs, kids, childScope(scope, extra), parent, path + ':' + i);
                }
                return;
            }

            self.renderElement(tag, attrs, kids, scope, parent, path);
        });
    };

    Renderer.prototype.renderText = function (raw, scope, parent, path) {
        var value = this.interpolate(raw, scope);
        var existing = this.prevCache.get(path);
        var node;

        if (existing && existing.nodeType === 3) {
            node = existing;
            if (node.nodeValue !== value) {
                node.nodeValue = value;
            }
        } else {
            node = document.createTextNode(value);
        }

        this.cache.set(path, node);
        parent.__mpKids.push(node);
    };

    Renderer.prototype.renderElement = function (tag, attrs, kids, scope, parent, path) {
        if (tag === 'block') {
            this.renderChildren(kids, scope, parent, path);
            return;
        }

        var mapped = Object.prototype.hasOwnProperty.call(TAG_MAP, tag) ? TAG_MAP[tag] : tag;
        if (mapped === null) {
            this.renderChildren(kids, scope, parent, path);
            return;
        }

        var existing = this.prevCache.get(path);
        var el;
        if (existing && existing.nodeType === 1 && existing.tagName.toLowerCase() === mapped) {
            el = existing;
        } else {
            el = document.createElement(mapped);
            if (mapped === 'img') {
                el.setAttribute('draggable', 'false');
                el.setAttribute('decoding', 'async');
            }
        }

        this.cache.set(path, el);
        // 每轮重建目标子节点列表
        el.__mpKids = [];

        var self = this;
        var applied = [];
        // style 可能来自模板、hidden、image mode 三处，先收集避免互相覆盖
        var styles = [];

        function set(name, value) {
            applied.push(name);
            el.setAttribute(name, value);
        }

        Object.keys(attrs).forEach(function (name) {
            var raw = attrs[name];

            if (name.indexOf('wx:') === 0 || IGNORE_ATTRS[name]) {
                return;
            }
            if (tag === 'canvas' && name === 'type') {
                return;
            }
            if (tag === 'input' && name === 'type') {
                return;
            }

            if (Object.prototype.hasOwnProperty.call(EVENT_MAP, name)) {
                bindEvent(el, name, raw, self.instance);
                return;
            }

            if (name.indexOf('data-') === 0) {
                var dv = evalValue(raw, scope);
                set(name, dv === null || dv === undefined ? '' : String(dv));
                return;
            }

            if (name === 'class') {
                set('class', evalString(raw, scope));
                return;
            }
            if (name === 'style') {
                styles.push(evalString(raw, scope));
                return;
            }
            if (name === 'id') {
                set('id', evalString(raw, scope));
                return;
            }
            if (name === 'hidden') {
                if (truthy(evalValue(raw, scope))) {
                    styles.push('display:none');
                }
                return;
            }

            if (BOOL_PROPS[name]) {
                var bv = raw === '' ? true : truthy(evalValue(raw, scope));
                if (bv) {
                    set(name, name === 'disabled' ? 'disabled' : '');
                    if (name === 'disabled') {
                        el.disabled = true;
                    }
                }
                return;
            }

            if (tag === 'input' && name === 'value') {
                var nv = evalString(raw, scope);
                if (el.value !== nv) {
                    var caret = null;
                    if (document.activeElement === el) {
                        try {
                            caret = el.selectionStart;
                        } catch (err) {
                            caret = null;
                        }
                    }
                    el.value = nv;
                    if (caret !== null) {
                        try {
                            el.setSelectionRange(caret, caret);
                        } catch (err) {
                            /* 数字键盘忽略 */
                        }
                    }
                }
                return;
            }

            if (name === 'maxlength') {
                var ml = evalValue(raw, scope);
                if (ml === -1 || ml === '-1') {
                    el.removeAttribute('maxlength');
                } else if (ml !== '' && ml !== null && ml !== undefined) {
                    set('maxlength', String(ml));
                }
                return;
            }

            if (name === 'focus') {
                if (truthy(evalValue(raw, scope)) && document.activeElement !== el) {
                    setTimeout(function () {
                        try {
                            el.focus();
                        } catch (err) {
                            /* 忽略 */
                        }
                    }, 0);
                }
                return;
            }

            if (tag === 'image' && name === 'mode') {
                var mode = evalString(raw, scope);
                var fit = 'fill';
                if (mode === 'aspectFill') {
                    fit = 'cover';
                } else if (mode === 'aspectFit') {
                    fit = 'contain';
                }
                styles.push('object-fit:' + fit);
                return;
            }

            var plain = evalString(raw, scope);
            if (plain === '') {
                el.removeAttribute(name);
            } else {
                set(name, plain);
            }
        });

        if (tag === 'input') {
            var type = attrs.type ? evalString(attrs.type, scope) : 'text';
            if (type === 'digit') {
                el.type = 'text';
                el.setAttribute('inputmode', 'decimal');
            } else if (type === 'number') {
                el.type = 'text';
                el.setAttribute('inputmode', 'numeric');
            } else if (type === 'password') {
                el.type = 'password';
            } else {
                el.type = 'text';
            }

            if (!el.__mpCompose) {
                el.__mpCompose = true;
                el.addEventListener('compositionstart', function () {
                    self.composing = true;
                });
                el.addEventListener('compositionend', function () {
                    self.composing = false;
                });
            }
        }

        // 清掉上一轮有、这一轮没有的属性，避免 wx:if 切换后残留
        if (styles.length) {
            set('style', convertInlineStyle(styles.join(';')));
        }

        var previous = el.__mpApplied || [];
        if (previous.length) {
            previous.forEach(function (name) {
                if (applied.indexOf(name) < 0) {
                    el.removeAttribute(name);
                }
            });
        }
        el.__mpApplied = applied;

        this.renderChildren(kids, scope, el, path);

        parent.__mpKids.push(el);
    };

    function bindEvent(el, name, handlerName, instance) {
        var nativeType = EVENT_MAP[name];
        var isCatch = name.indexOf('catch') === 0;
        var slot = nativeType + (isCatch ? ':catch' : ':bind');

        el.__mpListeners = el.__mpListeners || {};
        var prev = el.__mpListeners[slot];
        if (prev && prev.handlerName === handlerName) {
            return;
        }
        if (prev) {
            el.removeEventListener(nativeType, prev.fn);
        }

        var fn = function (nativeEvent) {
            if (nativeType === 'keydown') {
                if (nativeEvent.key !== 'Enter') {
                    return;
                }
                nativeEvent.preventDefault();
            }
            if (isCatch) {
                nativeEvent.stopPropagation();
            }
            var handler = instance[handlerName];
            if (typeof handler !== 'function') {
                console.warn('缺少事件处理函数: ' + handlerName);
                return;
            }
            handler.call(instance, wrapEvent(nativeEvent, el, nativeType));
        };

        el.addEventListener(nativeType, fn);
        el.__mpListeners[slot] = { handlerName: handlerName, fn: fn };
    }

    Renderer.prototype.interpolate = function (text, scope) {
        var compiled = compileValue(text);
        if (!compiled.parts.length) {
            return text;
        }
        var out = '';
        compiled.parts.forEach(function (part) {
            out += part.t === 's' ? part.v : toText(evalExpr(part.v, scope));
        });
        return out;
    };

    MP.Renderer = Renderer;
    MP.evalValue = evalValue;
    MP.compileValue = compileValue;
    MP.truthy = truthy;
})();
