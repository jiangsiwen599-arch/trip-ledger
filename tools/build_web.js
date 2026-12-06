'use strict';

/**
 * 小程序 → Web 构建脚本
 *
 * 输入：app/（原生小程序源码）
 * 输出：web/build/（pages.js / templates.js / app.css）+ 复制 assets
 *
 * 设计原则：页面 JS 与 utils 一行不改，靠运行时提供 Page/setData/wx。
 * 所以这里只做三件事：
 *   1. CommonJS 打包（浏览器不支持 require）
 *   2. WXML → AST（内联成 JS 变量，避免 file:// 下的 fetch 问题）
 *   3. WXSS → CSS（rpx 转 calc、page 选择器转 body、页面样式加作用域前缀）
 */

const fs = require('fs');
const path = require('path');
const wxml = require('./wxml');

const ROOT = path.resolve(__dirname, '..');
const APP = path.join(ROOT, 'app');
const OUT = path.join(ROOT, 'web', 'gen');

function read(file) {
    return fs.readFileSync(file, 'utf8');
}

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function walk(dir, filter, acc) {
    const list = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    for (let i = 0; i < list.length; i += 1) {
        const full = path.join(dir, list[i]);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) {
            walk(full, filter, acc);
        } else if (filter(full)) {
            acc.push(full);
        }
    }
    return acc;
}

/** app 内的路径 → 模块 id（无扩展名，正斜杠） */
function toId(absFile) {
    let rel = path.relative(APP, absFile).replace(/\\/g, '/');
    return rel.replace(/\.js$/, '');
}

/**
 * 从入口开始收集模块依赖。
 * 只解析静态 require('字面量')，本项目没有动态 require。
 */
function collectModules(entryFiles) {
    const modules = new Map();
    const pending = entryFiles.slice();

    while (pending.length) {
        const file = pending.pop();
        const id = toId(file);
        if (modules.has(id)) {
            continue;
        }

        let code = read(file);
        const dir = path.dirname(file);
        const deps = [];

        code = code.replace(/require\(\s*(['"])([^'"]+)\1\s*\)/g, function (whole, quote, spec) {
            let target;
            if (spec.startsWith('.')) {
                target = path.resolve(dir, spec);
            } else {
                // 包依赖（如 @tencent-ai/analytics）在 Web 端不需要
                return 'require(' + JSON.stringify(spec) + ')';
            }
            if (!/\.js$/.test(target)) {
                target += '.js';
            }
            if (!fs.existsSync(target)) {
                throw new Error('找不到模块 ' + spec + '（来自 ' + file + '）');
            }
            deps.push(target);
            return 'require(' + JSON.stringify(toId(target)) + ')';
        });

        modules.set(id, { id: id, code: code, file: file });
        deps.forEach(function (item) {
            pending.push(item);
        });
    }

    return modules;
}

function buildPagesJs(entries, modules, appEntry) {
    const parts = [];
    parts.push('/* 由 tools/build_web.js 生成，请勿直接编辑 */');
    parts.push('(function () {');
    parts.push('  var defs = {};');
    parts.push('  var cache = {};');
    parts.push('  function req(id) {');
    parts.push('    if (cache[id]) { return cache[id].exports; }');
    parts.push('    var m = { exports: {} };');
    parts.push('    cache[id] = m;');
    parts.push('    var fn = defs[id];');
    parts.push('    if (!fn) { throw new Error("模块未打包: " + id); }');
    parts.push('    fn(m, m.exports, req);');
    parts.push('    return m.exports;');
    parts.push('  }');

    modules.forEach(function (item) {
        parts.push('  defs[' + JSON.stringify(item.id) + '] = function (module, exports, require) {');
        parts.push(item.code);
        parts.push('  };');
    });

    // App 入口单独暴露，由 boot.js 在「存储就绪之后」调用：
    // onLaunch 要读设置，早了只会读到空档。
    if (appEntry) {
        parts.push('  window.MP.runApp = function () {');
        parts.push('    req(' + JSON.stringify(appEntry.id) + ');');
        parts.push('  };');
    }

    // 每个入口执行前标记页面名，Page() 才知道自己在注册哪一页
    entries.forEach(function (item) {
        parts.push('  window.MP.registrationName = ' + JSON.stringify(item.name) + ';');
        parts.push('  req(' + JSON.stringify(item.id) + ');');
        parts.push('  window.MP.registrationName = null;');
    });

    parts.push('})();');
    return parts.join('\n');
}

function buildMetaJs(titles, startPage) {
    return [
        '/* 由 tools/build_web.js 生成，请勿直接编辑 */',
        'window.__TITLES = ' + JSON.stringify(titles) + ';',
        'window.__START_PAGE = ' + JSON.stringify(startPage) + ';',
    ].join('\n');
}

/**
 * 生成 Service Worker：离线可用 + 自动更新。
 * 版本号取全部资源的大小与 mtime，内容变了才换缓存，避免每次构建都全量重下。
 */
function buildServiceWorker(webDir) {
    const assets = [
        'index.html',
        'manifest.webmanifest',
        'runtime/shell.css',
        'runtime/render.js',
        'runtime/wxapi.js',
        'runtime/runtime.js',
        'runtime/boot.js',
        'gen/app.css',
        'gen/pages.js',
        'gen/templates.js',
        'gen/meta.js',
        'assets/icon-180.png',
        'assets/icon-192.png',
        'assets/icon-512.png',
        'assets/tab-ledger.png',
        'assets/tab-ledger-on.png',
        'assets/tab-report.png',
        'assets/tab-report-on.png',
        'assets/tab-me.png',
        'assets/tab-me-on.png',
    ].filter(function (file) {
        return fs.existsSync(path.join(webDir, file));
    });

    let fingerprint = '';
    assets.forEach(function (file) {
        const stat = fs.statSync(path.join(webDir, file));
        fingerprint += file + ':' + stat.size + ':' + Math.floor(stat.mtimeMs);
    });
    const version = require('crypto').createHash('md5').update(fingerprint).digest('hex').slice(0, 10);

    const source = [
        '/* 由 tools/build_web.js 生成，请勿直接编辑 */',
        "const VERSION = 'v-" + version + "';",
        'const ASSETS = ' + JSON.stringify(assets.map((f) => './' + f), null, 4) + ';',
        '',
        '// 部署环境要求所有请求带 sharecode，从自身 URL 上取到再拼给每个资源；',
        '// 单个资源失败不阻塞安装，避免一个 403 就让整套离线能力报废。',
        'const QUERY = self.location.search || \'\';',
        'const ASSET_URLS = ASSETS.map(function (url) { return url + QUERY; });',
        '',
        'self.addEventListener(\'install\', function (event) {',
        '    event.waitUntil(',
        '        caches.open(VERSION).then(function (cache) {',
        '            return Promise.all(ASSET_URLS.map(function (url) {',
        '                return cache.add(url).catch(function () { return null; });',
        '            }));',
        '        }).then(function () {',
        '            return self.skipWaiting();',
        '        })',
        '    );',
        '});',
        '',
        'self.addEventListener(\'activate\', function (event) {',
        '    event.waitUntil(',
        '        caches.keys().then(function (keys) {',
        '            return Promise.all(keys.filter(function (key) { return key !== VERSION; }).map(function (key) {',
        '                return caches.delete(key);',
        '            }));',
        '        }).then(function () { return self.clients.claim(); })',
        '    );',
        '});',
        '',
        'self.addEventListener(\'fetch\', function (event) {',
        '    if (event.request.method !== \'GET\') { return; }',
        '    var url = new URL(event.request.url);',
        '    if (url.origin !== self.location.origin) { return; }',
        '',
        '    event.respondWith(',
        '        caches.match(event.request, { ignoreSearch: true }).then(function (hit) {',
        '            if (hit) { return hit; }',
        '            return fetch(event.request).then(function (response) {',
        '                if (response && response.status === 200 && response.type === \'basic\') {',
        '                    var copy = response.clone();',
        '                    caches.open(VERSION).then(function (cache) { cache.put(event.request, copy); });',
        '                }',
        '                return response;',
        '            }).catch(function () {',
        '                return caches.match(\'./index.html\');',
        '            });',
        '        })',
        '    );',
        '});',
        '',
    ].join('\n');

    fs.writeFileSync(path.join(webDir, 'sw.js'), source, 'utf8');
    return { version: version, count: assets.length };
}

function buildTemplatesJs(templates) {
    const lines = ['/* 由 tools/build_web.js 生成，请勿直接编辑 */', 'window.__TEMPLATES = {'];
    Object.keys(templates).forEach(function (key, i, arr) {
        lines.push('  ' + JSON.stringify(key) + ': ' + JSON.stringify(templates[key]) + (i < arr.length - 1 ? ',' : ''));
    });
    lines.push('};');
    return lines.join('\n');
}

/* ---------------- CSS 处理 ---------------- */

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function matchBrace(css, openIndex) {
    let depth = 0;
    for (let i = openIndex; i < css.length; i += 1) {
        if (css[i] === '{') {
            depth += 1;
        } else if (css[i] === '}') {
            depth -= 1;
            if (depth === 0) {
                return i;
            }
        }
    }
    return css.length;
}

/**
 * rpx → calc(var(--rpx) * N)
 * --rpx 由运行时按「min(视口宽, 480) / 750」写入，等价于小程序里 750rpx = 屏宽。
 *
 * 100vh / 100vw 一并换掉：小程序页面占据整个视口，而 Web 版要扣掉
 * 导航栏与 tabbar，直接用 vh 会让内容超出一屏。
 */
function convertRpx(css) {
    return css
        .replace(/(-?\d*\.?\d+)rpx/g, function (whole, num) {
            return 'calc(var(--rpx) * ' + num + ')';
        })
        .replace(/100vh/g, 'var(--host-h)')
        .replace(/100vw/g, 'var(--host-w)');
}

/** 给页面样式加作用域前缀，避免 7 个页面的同名类互相污染 */
function scopeCss(css, prefix) {
    let out = '';
    let i = 0;

    while (i < css.length) {
        const open = css.indexOf('{', i);
        if (open < 0) {
            out += css.slice(i);
            break;
        }

        const prelude = css.slice(i, open).trim();
        const close = matchBrace(css, open);
        const body = css.slice(open + 1, close);

        if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
            out += prelude + '{' + scopeCss(body, prefix) + '}';
        } else if (prelude.startsWith('@keyframes') || prelude.startsWith('@-webkit-keyframes') || prelude.startsWith('@font-face')) {
            out += prelude + '{' + body + '}';
        } else if (!prelude) {
            out += body;
        } else {
            const selectors = prelude
                .split(',')
                .map(function (item) {
                    return item.trim();
                })
                .filter(Boolean);

            const mapped = selectors.map(function (sel) {
                if (sel === 'page' || sel === ':root') {
                    return 'body';
                }
                if (sel.startsWith('body')) {
                    return sel;
                }
                return prefix ? prefix + ' ' + sel : sel;
            });

            out += mapped.join(', ') + '{' + body + '}';
        }

        i = close + 1;
    }

    return out;
}

function collectNonClassSelectors(css, file, warnings) {
    const clean = stripComments(css);
    const parts = clean.split('{');
    parts.forEach(function (chunk, idx) {
        if (idx === parts.length - 1) {
            return;
        }
        const prelude = chunk.slice(chunk.lastIndexOf('}') + 1).trim();
        if (!prelude || prelude.startsWith('@')) {
            return;
        }
        prelude.split(',').forEach(function (sel) {
            const s = sel.trim();
            if (!s || s.startsWith('.') || s === 'page' || s === ':root') {
                return;
            }
            warnings.push(file + ': 非类选择器 "' + s + '"（已加前缀，请确认行为）');
        });
    });
}

/* ---------------- 主流程 ---------------- */

function main() {
    const appJson = JSON.parse(read(path.join(APP, 'app.json')));
    const pages = appJson.pages || [];

    ensureDir(OUT);

    const warnings = [];
    const templates = {};
    const entries = [];
    const titles = {};

    pages.forEach(function (page) {
        const jsFile = path.join(APP, page + '.js');
        const wxmlFile = path.join(APP, page + '.wxml');
        const jsonFile = path.join(APP, page + '.json');
        if (!fs.existsSync(jsFile)) {
            throw new Error('页面缺少 js：' + page);
        }
        if (!fs.existsSync(wxmlFile)) {
            throw new Error('页面缺少 wxml：' + page);
        }

        const name = page.split('/').pop();
        entries.push({ id: toId(jsFile), name: name });

        let config = {};
        if (fs.existsSync(jsonFile)) {
            config = JSON.parse(read(jsonFile));
        }
        titles[name] = config.navigationBarTitleText || appJson.window.navigationBarTitleText || '差旅流水';

        const ast = wxml.compact(wxml.parse(read(wxmlFile)));
        templates[name] = ast;
    });

    // 1. 页面逻辑（含 app.js：它的 onLaunch 负责系统通知续排）
    const appFile = path.join(APP, 'app.js');
    const appEntry = fs.existsSync(appFile) ? { id: toId(appFile) } : null;
    const sourceFiles = entries.map(function (item) {
        return path.join(APP, item.id + '.js');
    });
    if (appEntry) {
        sourceFiles.push(appFile);
    }
    const modules = collectModules(sourceFiles);
    const pagesJs = buildPagesJs(entries, modules, appEntry);
    fs.writeFileSync(path.join(OUT, 'pages.js'), pagesJs, 'utf8');

    // 2. 模板
    fs.writeFileSync(path.join(OUT, 'templates.js'), buildTemplatesJs(templates), 'utf8');

    // 2b. 元信息（标题 / 起始页）
    const startName = (pages[0] || 'pages/index/index').split('/').pop();
    fs.writeFileSync(path.join(OUT, 'meta.js'), buildMetaJs(titles, startName), 'utf8');

    // 3. 样式：全局 + 各页面作用域化
    let css = '';
    css += '/* 由 tools/build_web.js 生成，请勿直接编辑 */\n';

    const appWxss = read(path.join(APP, 'app.wxss'));
    collectNonClassSelectors(appWxss, 'app.wxss', warnings);
    css += scopeCss(stripComments(appWxss), '') + '\n';

    pages.forEach(function (page) {
        const wxssFile = path.join(APP, page + '.wxss');
        if (!fs.existsSync(wxssFile)) {
            return;
        }
        const name = page.split('/').pop();
        const source = read(wxssFile);
        collectNonClassSelectors(source, page + '.wxss', warnings);
        const scoped = scopeCss(stripComments(source), '.page-' + name);
        css += '\n/* ---- ' + page + ' ---- */\n' + scoped + '\n';
    });

    fs.writeFileSync(path.join(OUT, 'app.css'), convertRpx(css), 'utf8');

    // 4. assets
    const assetDir = path.join(APP, 'assets');
    if (fs.existsSync(assetDir)) {
        ensureDir(path.join(ROOT, 'web', 'assets'));
        fs.readdirSync(assetDir).forEach(function (file) {
            fs.copyFileSync(path.join(assetDir, file), path.join(ROOT, 'web', 'assets', file));
        });
    }

    // 5. Service Worker（离线）
    const sw = buildServiceWorker(path.join(ROOT, 'web'));

    // 6. 报告
    console.log('页面数        ' + pages.length);
    console.log('模块数        ' + modules.size);
    console.log('pages.js      ' + (pagesJs.length / 1024).toFixed(1) + ' KB');
    console.log('templates.js  ' + (fs.statSync(path.join(OUT, 'templates.js')).size / 1024).toFixed(1) + ' KB');
    console.log('app.css       ' + (fs.statSync(path.join(OUT, 'app.css')).size / 1024).toFixed(1) + ' KB');
    console.log('sw.js         ' + sw.version + '（' + sw.count + ' 个资源）');
    if (warnings.length) {
        console.log('\n注意：');
        warnings.forEach(function (item) {
            console.log('  - ' + item);
        });
    }
    console.log('\n构建完成 → web/gen/');
}

main();
