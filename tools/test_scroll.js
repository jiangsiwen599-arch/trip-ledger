'use strict';

/**
 * 滚动与固定层测试
 * 验证：页内 position:fixed 的按钮条不随内容滚动（包含块必须是 #stage 而不是滚动容器）
 * 用法：node tools/serve_web.js 8123 & ; node tools/test_scroll.js
 */

const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8123/';

let pass = 0;
let fail = 0;
const misses = [];

function check(name, ok, detail) {
    if (ok) {
        pass += 1;
        console.log('  ✓ ' + name + (detail ? '  ' + detail : ''));
    } else {
        fail += 1;
        misses.push(name + (detail ? '  ' + detail : ''));
        console.log('  ✗ ' + name + (detail ? '  ' + detail : ''));
    }
}

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--no-sandbox', '--disable-features=IsolateOrigins'],
    });
    const page = await browser.newPage();
    await page.setCacheEnabled(false);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));

    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 1200));

    /* ---------- 1. 外框三段式：导航栏固定、内容区滚动、tabbar 固定 ---------- */
    console.log('\n[1] 外框分层');
    const frame = await page.evaluate(() => {
        const r = (id) => {
            const el = document.getElementById(id);
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) };
        };
        const app = document.getElementById('app');
        const stage = document.getElementById('stage');
        return {
            innerH: window.innerHeight,
            app: r('app'),
            navbar: r('navbar'),
            stage: r('stage'),
            tabbar: r('tabbar'),
            navbarPos: getComputedStyle(document.getElementById('navbar')).position,
            stageOverflow: getComputedStyle(stage).overflow,
            hostOverflow: getComputedStyle(document.querySelector('#stage > div .mp-scroll')).overflowY,
            stageTransform: getComputedStyle(stage).transform,
            hostTransform: getComputedStyle(document.querySelector('#stage > div .mp-scroll')).transform,
        };
    });

    check('外框铺满视口高度', frame.app.h === frame.innerH, `app ${frame.app.h} / 视口 ${frame.innerH}`);
    check('导航栏在顶部（top=0）', frame.navbar.top === 0, `top ${frame.navbar.top}`);
    check('tabbar 贴底', frame.tabbar.bottom === frame.innerH, `bottom ${frame.tabbar.bottom} / 视口 ${frame.innerH}`);
    check('导航栏与 tabbar 之间正好是内容区', frame.navbar.bottom === frame.stage.top && frame.stage.bottom === frame.tabbar.top, `${frame.navbar.bottom} → ${frame.stage.top} … ${frame.stage.bottom} → ${frame.tabbar.top}`);
    check('#stage 自身不滚动', frame.stageOverflow === 'hidden', frame.stageOverflow);
    check('页面容器负责滚动', frame.hostOverflow === 'auto' || frame.hostOverflow === 'scroll', frame.hostOverflow);
    check('#stage 是 fixed 的包含块（有 transform）', frame.stageTransform !== 'none', frame.stageTransform);
    // 滚动层绝不能有 transform：一旦有，页内 fixed 按钮条就会以它为包含块，跟着内容滚走
    check('滚动层不是 fixed 包含块（无 transform）', frame.hostTransform === 'none', frame.hostTransform);

    /* ---------- 2. 「记一笔」页：底部动作条在滚动中不动 ---------- */
    console.log('\n[2] 页内固定按钮条');
    await page.evaluate(() => {
        MP.router.navigateTo('/pages/entry/entry');
    });
    await new Promise((r) => setTimeout(r, 900));

    // 页面栈里旧页面是 display:none 留在原地，必须挑可见的那个宿主
    const before = await page.evaluate(() => {
        const hosts = Array.prototype.slice.call(document.querySelectorAll('#stage > div'));
        const host = hosts.filter((el) => getComputedStyle(el).display !== 'none').pop();
        const bar = document.querySelector('.actions');
        const stage = document.getElementById('stage');
        if (!host || !bar) return null;
        // 「记一笔」内容刚好比一屏多几像素，滚不动。补一段临时高度来验证滚动机制本身，
        // 不改业务样式，测完即随页面销毁。
        const scroller = host.querySelector('.mp-scroll');
        scroller.style.paddingBottom = '600px';
        const b = bar.getBoundingClientRect();
        const s = stage.getBoundingClientRect();
        return {
            barTop: Math.round(b.top),
            barBottom: Math.round(b.bottom),
            stageBottom: Math.round(s.bottom),
            scrollH: scroller.scrollHeight,
            clientH: scroller.clientHeight,
            scrollTop: scroller.scrollTop,
            scrollable: scroller.scrollHeight > scroller.clientHeight + 4,
        };
    });

    check('「记一笔」页底部动作条存在', !!before);
    if (before) {
        check('页面内容确实超过一屏（可滚动）', before.scrollable, `内容 ${before.scrollH} / 可视 ${before.clientH}`);
        check('动作条贴在内容区底边', Math.abs(before.barBottom - before.stageBottom) <= 1, `bar ${before.barBottom} / stage ${before.stageBottom}`);

        const after = await page.evaluate(() => {
            const hosts = Array.prototype.slice.call(document.querySelectorAll('#stage > div'));
            const host = hosts.filter((el) => getComputedStyle(el).display !== 'none').pop();
            const scroller = host.querySelector('.mp-scroll');
            scroller.scrollTop = scroller.scrollHeight;
            return new Promise((resolve) => {
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        const bar = document.querySelector('.actions');
                        const b = bar.getBoundingClientRect();
                        resolve({
                            barTop: Math.round(b.top),
                            barBottom: Math.round(b.bottom),
                            scrollTop: scroller.scrollTop,
                        });
                    });
                });
            });
        });

        check('确实滚动了', after.scrollTop > 0, `scrollTop ${after.scrollTop}`);
        check('滚动后动作条位置不变（不跟滚）', Math.abs(after.barTop - before.barTop) <= 1, `滚动前 ${before.barTop} → 滚动后 ${after.barTop}`);
        check('滚动后动作条仍贴底边', Math.abs(after.barBottom - before.stageBottom) <= 1, `bar ${after.barBottom} / stage ${before.stageBottom}`);
    }

    /* ---------- 3. 首页底部按钮条不压 tabbar ---------- */
    console.log('\n[3] 首页底部按钮条与 tabbar 不重叠');
    await page.evaluate(() => {
        MP.router.navigateBack();
    });
    await new Promise((r) => setTimeout(r, 700));

    const home = await page.evaluate(() => {
        const bar = document.querySelector('.bottom-bar');
        const tab = document.getElementById('tabbar');
        if (!bar) return null;
        const b = bar.getBoundingClientRect();
        const t = tab.getBoundingClientRect();
        return {
            barBottom: Math.round(b.bottom),
            tabTop: Math.round(t.top),
            overlap: Math.round(b.bottom) > Math.round(t.top),
        };
    });

    if (home) {
        check('底部按钮条在 tabbar 之上', !home.overlap, `bar底 ${home.barBottom} / tab顶 ${home.tabTop}`);
    } else {
        check('首页底部按钮条存在', false, '未找到 .bottom-bar');
    }

    check('无脚本运行时错误', errs.length === 0, errs.join(' | '));

    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
    if (fail) {
        console.log('失败项：');
        misses.forEach((m) => console.log('  - ' + m));
    }
    await browser.close();
    process.exit(fail === 0 ? 0 : 1);
})();
