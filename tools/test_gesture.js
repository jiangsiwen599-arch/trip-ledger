/**
 * 手势与键盘避让测试
 *   1. 左缘右滑能返回上一页
 *   2. 起点不在左缘 / 拖动不够 / 栈只有一层 → 都不返回
 *   3. 键盘高度变量能把 #app 压矮
 *   4. 聚焦输入框会把它滚进可见区
 */

const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const URL = 'http://127.0.0.1:8123/';

let pass = 0;
let fail = 0;

function check(name, ok, detail) {
    if (ok) {
        pass += 1;
        console.log('  ✓ ' + name);
    } else {
        fail += 1;
        console.log('  ✗ ' + name + (detail !== undefined ? '  →  ' + detail : ''));
    }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 在页面里模拟一次触摸拖动（返回手势用） */
function swipeScript(fromX, toX, y, steps) {
    return `
        (function () {
            var stage = document.getElementById('stage');
            function ev(type, x) {
                var t = new Touch({ identifier: 1, target: stage, clientX: x, clientY: ${y}, pageX: x, pageY: ${y} });
                return new TouchEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    touches: type === 'touchend' ? [] : [t],
                    targetTouches: type === 'touchend' ? [] : [t],
                    changedTouches: [t],
                });
            }
            stage.dispatchEvent(ev('touchstart', ${fromX}));
            for (var i = 1; i <= ${steps}; i += 1) {
                var x = ${fromX} + ((${toX} - ${fromX}) * i) / ${steps};
                stage.dispatchEvent(ev('touchmove', x));
            }
            stage.dispatchEvent(ev('touchend', ${toX}));
            return MP.stack.length;
        })()
    `;
}

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--no-sandbox'],
    });
    const page = await browser.newPage();
    await page.setCacheEnabled(false);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

    const errs = [];
    page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
    page.on('console', (m) => {
        if (m.type() === 'error') errs.push('[error] ' + m.text());
    });

    await page.goto(URL, { waitUntil: 'networkidle0' });
    await wait(1200);

    const state = () =>
        page.evaluate(() => ({
            depth: MP.stack.length,
            name: MP.stack.length ? MP.stack[MP.stack.length - 1].name : '',
            backVisible: getComputedStyle(document.getElementById('navbarBack')).visibility,
        }));

    /* ---------- 1. 进二级页再右滑 ---------- */
    console.log('\n[1] 左缘右滑返回');
    await page.evaluate(() => MP.router.navigateTo('/pages/entry/entry'));
    await wait(700);

    let s = await state();
    check('已进入记一笔（栈深 2）', s.depth === 2 && s.name === 'entry', s.depth + '/' + s.name);
    check('返回箭头可见', s.backVisible === 'visible', s.backVisible);

    await page.evaluate(swipeScript(10, 300, 320, 12));
    await wait(500);

    s = await state();
    check('右滑后回到首页', s.depth === 1 && s.name === 'index', s.depth + '/' + s.name);

    /* ---------- 2. 起点不在左缘 ---------- */
    console.log('\n[2] 起点不在左缘');
    await page.evaluate(() => MP.router.navigateTo('/pages/entry/entry'));
    await wait(600);
    await page.evaluate(swipeScript(200, 360, 320, 10));
    await wait(450);
    s = await state();
    check('从屏幕中间拖不返回', s.depth === 2 && s.name === 'entry', s.depth + '/' + s.name);

    /* ---------- 3. 拖动距离不足 ---------- */
    console.log('\n[3] 拖动不够');
    await page.evaluate(swipeScript(10, 50, 320, 6));
    await wait(450);
    s = await state();
    check('只拖 40px 会弹回，不返回', s.depth === 2 && s.name === 'entry', s.depth + '/' + s.name);

    /* ---------- 4. 超过提交阈值的短拖 ---------- */
    console.log('\n[4] 拖到刚过阈值');
    await page.evaluate(swipeScript(10, 150, 320, 8));
    await wait(450);
    s = await state();
    check('拖 140px 应该返回（阈值约 109px）', s.depth === 1 && s.name === 'index', s.depth + '/' + s.name);

    /* ---------- 5. 纵向手势不抢 ---------- */
    console.log('\n[5] 纵向滚动');
    await page.evaluate(() => MP.router.navigateTo('/pages/entry/entry'));
    await wait(600);
    await page.evaluate(`
        (function () {
            var stage = document.getElementById('stage');
            function ev(type, x, y) {
                var t = new Touch({ identifier: 1, target: stage, clientX: x, clientY: y, pageX: x, pageY: y });
                return new TouchEvent(type, {
                    bubbles: true, cancelable: true,
                    touches: type === 'touchend' ? [] : [t],
                    targetTouches: type === 'touchend' ? [] : [t],
                    changedTouches: [t],
                });
            }
            stage.dispatchEvent(ev('touchstart', 12, 600));
            stage.dispatchEvent(ev('touchmove', 20, 500));
            stage.dispatchEvent(ev('touchmove', 28, 400));
            stage.dispatchEvent(ev('touchend', 30, 380));
        })()
    `);
    await wait(400);
    s = await state();
    check('左缘竖着拖不触发返回', s.depth === 2 && s.name === 'entry', s.depth + '/' + s.name);

    /* ---------- 5. 栈只有一层时 ---------- */
    console.log('\n[5] 栈底不返回');
    await page.evaluate(() => MP.router.switchTab('/pages/index/index'));
    await wait(600);
    await page.evaluate(swipeScript(10, 320, 320, 12));
    await wait(450);
    s = await state();
    check('首页右滑不动（已是栈底）', s.depth === 1 && s.name === 'index', s.depth + '/' + s.name);
    check('首页不显示返回箭头', s.backVisible === 'hidden', s.backVisible);

    /* ---------- 6. 键盘高度压缩 ---------- */
    console.log('\n[6] 键盘高度补偿');
    const kb = await page.evaluate(() => {
        const app = document.getElementById('app');
        const before = Math.round(app.getBoundingClientRect().height);
        document.documentElement.style.setProperty('--kb-h', '300px');
        const after = Math.round(app.getBoundingClientRect().height);
        document.documentElement.style.setProperty('--kb-h', '0px');
        const reset = Math.round(app.getBoundingClientRect().height);
        return { inner: window.innerHeight, before, after, reset };
    });
    check('键盘 0 时铺满可视高', Math.abs(kb.before - kb.inner) <= 1, kb.before + ' vs ' + kb.inner);
    check('键盘 300px 时高度减 300', Math.abs(kb.before - kb.after - 300) <= 2, kb.before + ' → ' + kb.after);
    check('键盘收起后恢复', Math.abs(kb.reset - kb.before) <= 1, String(kb.reset));

    /* ---------- 7. 聚焦输入框自动滚入可视区 ---------- */
    console.log('\n[7] 输入框自动滚入');
    await page.evaluate(() => MP.router.navigateTo('/pages/entry/entry'));
    await wait(700);

    const scroll = await page.evaluate(async () => {
        const entry = MP.stack[MP.stack.length - 1];
        const scroller = entry.scroller;
        const root = scroller.firstElementChild || scroller;
        // 人为撑高内容，制造足够滚动空间，好观察抬起行为
        root.style.paddingBottom = '1400px';

        const inputs = Array.from(entry.host.querySelectorAll('input'));
        const first = inputs[0];
        if (!first) {
            return { ok: false, reason: '没有 input' };
        }

        scroller.scrollTop = scroller.scrollHeight;
        await new Promise((r) => setTimeout(r, 60));
        const before = scroller.scrollTop;

        first.focus();
        await new Promise((r) => setTimeout(r, 900));

        const rect = first.getBoundingClientRect();
        const hostRect = scroller.getBoundingClientRect();
        return {
            ok: true,
            before,
            after: scroller.scrollTop,
            visible: rect.top >= hostRect.top - 1 && rect.bottom <= hostRect.bottom + 1,
            inputCount: inputs.length,
        };
    });

    check('页面里找到输入框', scroll.ok && scroll.inputCount > 0, scroll.reason || String(scroll.inputCount));
    if (scroll.ok) {
        check('聚焦后页面向上滚动', scroll.after < scroll.before, scroll.before + ' → ' + scroll.after);
        check('聚焦的输入框进入可视区', scroll.visible === true, JSON.stringify({ top: scroll.after }));
    }

    /* ---------- 8. App 入口在存储就绪后执行 ---------- */
    console.log('\n[8] App 入口');
    const appState = await page.evaluate(() => ({
        hasApp: !!(window.MP && window.MP.app && typeof window.MP.app.onLaunch === 'function'),
        name: window.MP.app && window.MP.app.globalData ? window.MP.app.globalData.appName : '',
        hasRunApp: typeof window.MP.runApp === 'function',
    }));
    check('App 已注册并跑过 onLaunch', appState.hasApp, String(appState.hasApp));
    check('App 名称正确', appState.name === '差旅流水单', appState.name);
    check('runApp 入口存在', appState.hasRunApp === true, String(appState.hasRunApp));

    /* ---------- 9. 无脚本错误 ---------- */
    console.log('\n[9] 运行期无报错');
    check('无 pageerror / console.error', errs.length === 0, errs.slice(0, 3).join(' | '));

    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项\n');

    await browser.close();
    process.exit(fail === 0 ? 0 : 1);
})();
