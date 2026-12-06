// 静态校验：页面完整性、事件绑定、本地引用
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..', 'app');
let errors = [];
let warnings = [];
let checks = 0;

function read(file) {
    return fs.readFileSync(path.join(APP, file), 'utf8');
}

function exists(file) {
    return fs.existsSync(path.join(APP, file));
}

const appJson = JSON.parse(read('app.json'));
const pages = appJson.pages || [];

checks += 1;
if (!appJson.lazyCodeLoading) {
    errors.push('app.json 缺少 lazyCodeLoading');
}

pages.forEach(function (page) {
    ['js', 'wxml', 'json'].forEach(function (ext) {
        checks += 1;
        if (!exists(page + '.' + ext)) {
            errors.push('页面文件缺失：' + page + '.' + ext);
        }
    });
});

// tabBar
(appJson.tabBar && appJson.tabBar.list ? appJson.tabBar.list : []).forEach(function (item) {
    checks += 2;
    if (pages.indexOf(item.pagePath) < 0) {
        errors.push('tabBar 页面未在 pages 中声明：' + item.pagePath);
    }
    [item.iconPath, item.selectedIconPath].forEach(function (icon) {
        checks += 1;
        if (icon && !exists(icon)) {
            errors.push('tabBar 图标不存在：' + icon);
        }
    });
});

// 页内选择器是混入的，方法不在页面 JS 正文里，先收集它们
const pickerSource = read('utils/picker.js');
const mixinStart = pickerSource.indexOf('const datePickerMethods = {');
const mixinEnd = pickerSource.indexOf('\n};', mixinStart);
const mixinBlock = pickerSource.slice(mixinStart, mixinEnd);
const mixinNames = [];
const mixinRe = /^\s{4}([A-Za-z_$][\w$]*)\(/gm;
let mixinMatch;
while ((mixinMatch = mixinRe.exec(mixinBlock)) !== null) {
    mixinNames.push(mixinMatch[1]);
}

// 模板里的绑定会解析到使用它的页面，得按模板名分组校验
const tplFile = 'templates/sheets.wxml';
const tplHandlers = {};
if (exists(tplFile)) {
    const tplSource = read(tplFile);
    const blockRe = /<template name="([\w-]+)">([\s\S]*?)<\/template>/g;
    let block;
    while ((block = blockRe.exec(tplSource)) !== null) {
        const name = block[1];
        const body = block[2];
        const handlers = [];
        const re = /\b(?:bind|catch|capture-bind|capture-catch)([a-z]+)="([^"{}]+)"/g;
        let m;
        while ((m = re.exec(body)) !== null) {
            handlers.push(m[2]);
        }
        tplHandlers[name] = handlers;
    }
}

// 事件绑定 → 页面方法
pages.forEach(function (page) {
    if (!exists(page + '.wxml')) {
        return;
    }
    const wxml = read(page + '.wxml');
    const js = read(page + '.js');
    const bindings = [];
    const re = /\b(?:bind|catch|capture-bind|capture-catch)([a-z]+)="([^"{}]+)"/g;
    let match;
    while ((match = re.exec(wxml)) !== null) {
        bindings.push(match[2]);
    }
    bindings.forEach(function (handler) {
        checks += 1;
        if (js.indexOf(handler + '(') < 0) {
            errors.push(page + '：WXML 绑定了 ' + handler + '，但页面 JS 里没有这个方法');
        }
    });

    // 选择器方法必须在页面里字面定义，不依赖运行时混入
    checks += 1;
    if (js.indexOf('Object.assign(PAGE, picker.datePickerMethods)') >= 0) {
        errors.push(page + '：还在用运行时混入，改成在页面里字面定义选择器方法');
    }

    // 预览环境不处理 template / import：选择器必须内联在页面里
    checks += 1;
    if (/<template[\s>]/.test(wxml)) {
        errors.push(page + '.wxml 用了 <template>，预览环境不渲染，必须内联');
    }
    checks += 1;
    if (/<import[\s]/.test(wxml)) {
        errors.push(page + '.wxml 用了 <import>，预览环境不渲染，必须内联');
    }

    const hasPickerEntry = ['bindtap="dpOpen"', 'bindtap="tpOpen"', 'bindtap="lpOpen"', 'bindtap="openYearPicker"']
        .some(function (token) {
            return wxml.indexOf(token) >= 0;
        });
    if (hasPickerEntry) {
        checks += 1;
        if (wxml.indexOf('class="pk-inline"') < 0) {
            errors.push(page + '.wxml 有打开选择器的入口，但没有内联展开的选择器');
        }
        checks += 1;
        if (js.indexOf('applyPicked(') < 0) {
            errors.push(page + '：用了选择器但没实现 applyPicked');
        }
    }

    // 原生 picker / switch 在预览环境点了不响应，必须用页内实现
    checks += 1;
    if (/<picker[\s>]/.test(wxml)) {
        errors.push(page + '.wxml 还在用原生 <picker>，预览环境点击无响应');
    }
    checks += 1;
    if (/<switch[\s>]/.test(wxml)) {
        errors.push(page + '.wxml 还在用原生 <switch>，预览环境点击无响应');
    }
});

// require 路径
function walk(dir) {
    const out = [];
    fs.readdirSync(path.join(APP, dir)).forEach(function (name) {
        const rel = path.join(dir, name);
        if (name === 'node_modules' || name === '.workbuddy') {
            return;
        }
        const stat = fs.statSync(path.join(APP, rel));
        if (stat.isDirectory()) {
            out.push.apply(out, walk(rel));
        } else if (name.endsWith('.js')) {
            out.push(rel);
        }
    });
    return out;
}

const jsFiles = walk('.');
jsFiles.forEach(function (file) {
    const source = read(file);
    const re = /require\('([^']+)'\)/g;
    let match;
    while ((match = re.exec(source)) !== null) {
        const target = match[1];
        if (target.indexOf('.') !== 0) {
            continue;
        }
        checks += 1;
        const resolved = path.normalize(path.join(path.dirname(file), target));
        if (!exists(resolved) && !exists(resolved + '.js')) {
            errors.push(file + '：引用了不存在的模块 ' + target);
        }
    }
});

// WXML 里不该出现的浏览器 API / 不支持的语法
pages.forEach(function (page) {
    if (!exists(page + '.wxml')) {
        return;
    }
    const wxml = read(page + '.wxml');
    ['document.', 'window.', 'localStorage', '?.', '??'].forEach(function (bad) {
        checks += 1;
        if (wxml.indexOf(bad) >= 0) {
            errors.push(page + '.wxml 含有不支持的写法：' + bad);
        }
    });
});

// WXSS 里 checkpoint
pages.forEach(function (page) {
    if (!exists(page + '.wxss')) {
        return;
    }
    const wxss = read(page + '.wxss');
    checks += 1;
    if (/background-image\s*:\s*url\(/.test(wxss)) {
        warnings.push(page + '.wxss 用背景图引本地图片，小程序不支持');
    }
});

console.log('检查项 ' + checks + '，错误 ' + errors.length + '，警告 ' + warnings.length);
errors.forEach(function (item) {
    console.log('  ✗ ' + item);
});
warnings.forEach(function (item) {
    console.log('  ! ' + item);
});
process.exit(errors.length ? 1 : 0);
