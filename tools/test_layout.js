'use strict';

/**
 * 布局遮挡检测
 * 检查：横向溢出、元素越界、内容被固定条遮挡、确认弹层定位与滚动后可见性
 * 用法：node tools/serve_web.js 8123 & ; node tools/test_layout.js
 */

const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8123/';

let pass = 0;
let fail = 0;
const issues = [];

function ok(name, detail) {
    pass += 1;
    console.log('  ✓ ' + name + (detail ? '  ' + detail : ''));
}

function bad(name, detail) {
    fail += 1;
    issues.push(name + (detail ? '  ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? '  ' + detail : ''));
}

function check(name, cond, detail) {
    if (cond) ok(name, detail);
    else bad(name, detail);
}

const PAGES = [
    { name: 'index', url: '/pages/index/index', title: '首页' },
    { name: 'entry', url: '/pages/entry/entry', title: '记一笔' },
    { name: 'reports', url: '/pages/reports/reports', title: '报销' },
    { name: 'period', url: '/pages/period/period', title: '周期费用' },
    { name: 'stats', url: '/pages/stats/stats', title: '统计' },
    { name: 'settings', url: '/pages/settings/settings', title: '设置' },
];

/* 采集：横向溢出 + 元素越界 */
async function measure(page) {
    return page.evaluate(() => {
        const stage = document.getElementById('stage');
        const sr = stage.getBoundingClientRect();
        const hosts = Array.prototype.slice.call(document.querySelectorAll('#stage > div'));
        const host = hosts.filter((el) => getComputedStyle(el).display !== 'none').pop();
        const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const hostOverflow = host ? host.scrollWidth - host.clientWidth : 0;

        const out = [];
        if (host) {
            const all = host.querySelectorAll('*');
            for (let i = 0; i < all.length; i += 1) {
                const el = all[i];
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
                const r = el.getBoundingClientRect();
                if (r.width < 1 || r.height < 1) continue;
                if (r.right > sr.right + 1.5 || r.left < sr.left - 1.5) {
                    out.push({
                        cls: String(el.className).slice(0, 40),
                        tag: el.tagName.toLowerCase(),
                        left: Math.round(r.left),
                        right: Math.round(r.right),
                        stageLeft: Math.round(sr.left),
                        stageRight: Math.round(sr.right),
                    });
                }
            }
        }
        return {
            docOverflow: docOverflow,
            hostOverflow: hostOverflow,
            stageRect: { left: Math.round(sr.left), right: Math.round(sr.right), top: Math.round(sr.top), bottom: Math.round(sr.bottom) },
            outOfBounds: out.slice(0, 8),
            outCount: out.length,
        };
    });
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
    page.on('pageerror', (e) => errs.push(e.message));

    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 1200));

    /* ---------- 1. 六个页面：横向溢出与元素越界 ---------- */
    for (const item of PAGES) {
        console.log('\n[' + item.title + '] ' + item.url);
        await page.evaluate((url) => {
            const stack = MP.stack;
            while (stack.length > 1) {
                MP.router.navigateBack();
            }
            MP.router.navigateTo(url);
        }, item.url);
        await new Promise((r) => setTimeout(r, 700));

        const m = await measure(page);
        check('无横向滚动溢出', m.hostOverflow <= 1 && m.docOverflow <= 1, `文档 ${m.docOverflow}px / 内容区 ${m.hostOverflow}px`);

        if (m.outCount === 0) {
            ok('无元素越出内容区边界');
        } else {
            const sample = m.outOfBounds
                .map((e) => `${e.tag}.${e.cls}(${e.left}~${e.right} vs ${e.stageLeft}~${e.stageRight})`)
                .join('; ');
            bad('元素越出内容区边界', m.outCount + ' 处：' + sample);
        }
    }

    /* ---------- 2. 「记一笔」：内容是否被底部动作条遮挡 ---------- */
    console.log('\n[记一笔] 内容与固定动作条');
    await page.evaluate(() => {
        const stack = MP.stack;
        while (stack.length > 1) MP.router.navigateBack();
        MP.router.navigateTo('/pages/entry/entry');
    });
    await new Promise((r) => setTimeout(r, 800));

    const cover = await page.evaluate(() => {
        // 量「内容流最后一个元素」的底边，与动作条顶边比较
        const hosts = Array.prototype.slice.call(document.querySelectorAll('#stage > div'));
        const host = hosts.filter((el) => getComputedStyle(el).display !== 'none').pop();
        const bar = document.querySelector('.actions');
        const pageRoot = host.querySelector('.page');
        if (!pageRoot || !bar) return null;

        const kids = Array.prototype.slice.call(pageRoot.children).filter((el) => {
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return cs.display !== 'none' && cs.position !== 'fixed' && r.height > 1;
        });
        const last = kids[kids.length - 1];
        host.scrollTop = host.scrollHeight;

        return new Promise((resolve) => {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    const barRect = bar.getBoundingClientRect();
                    const lastRect = last.getBoundingClientRect();
                    resolve({
                        lastBottom: Math.round(lastRect.bottom),
                        barTop: Math.round(barRect.top),
                        gap: Math.round(barRect.top - lastRect.bottom),
                        covered: lastRect.bottom > barRect.top + 1,
                        pagePadBottom: getComputedStyle(pageRoot).paddingBottom,
                        barHeight: Math.round(barRect.height),
                    });
                });
            });
        });
    });

    if (cover) {
        check('滚到底时最后一块内容不被动作条遮挡', !cover.covered, `内容底 ${cover.lastBottom} / 条顶 ${cover.barTop}（间距 ${cover.gap}px，页面留白 ${cover.pagePadBottom}，条高 ${cover.barHeight}）`);
    } else {
        bad('内容遮挡检测可用', '未找到 .page 或 .actions');
    }

    /* ---------- 3. 确认弹层：定位 + 滚到底后仍可见可点 ---------- */
    console.log('\n[记一笔] 删除确认层');
    const dlg1 = await page.evaluate(() => {
        const entry = MP.stack[MP.stack.length - 1];
        if (entry && entry.inst && typeof entry.inst.handleDelete === 'function') {
            entry.inst.handleDelete();
            return true;
        }
        return false;
    });
    check('能打开删除确认层', dlg1 === true);

    if (dlg1) {
        await new Promise((r) => setTimeout(r, 300));

        const posBefore = await page.evaluate(() => {
            const mask = document.querySelector('.cf-mask');
            const panel = document.querySelector('.cf-panel');
            const stage = document.getElementById('stage');
            if (!mask || !panel) return null;
            const mr = mask.getBoundingClientRect();
            const pr = panel.getBoundingClientRect();
            const sr = stage.getBoundingClientRect();
            const cx = Math.round(pr.left + pr.width / 2);
            const cy = Math.round(pr.top + pr.height / 2);
            const hit = document.elementFromPoint(cx, cy);
            return {
                mask: [Math.round(mr.left), Math.round(mr.top), Math.round(mr.right), Math.round(mr.bottom)],
                stage: [Math.round(sr.left), Math.round(sr.top), Math.round(sr.right), Math.round(sr.bottom)],
                panel: [Math.round(pr.left), Math.round(pr.top), Math.round(pr.right), Math.round(pr.bottom)],
                hitInside: !!(hit && (hit === panel || panel.contains(hit))),
                hitCls: hit ? String(hit.className).slice(0, 30) : '(null)',
            };
        });

        check('确认层覆盖整个内容区', !!posBefore && posBefore.mask.join() === posBefore.stage.join(), posBefore ? posBefore.mask.join(' / ') : '未找到');
        check('面板在内容区内（不越界）', !!posBefore && posBefore.panel[0] >= posBefore.stage[0] - 1 && posBefore.panel[2] <= posBefore.stage[2] + 1);
        check('面板中心可被命中（能点）', !!posBefore && posBefore.hitInside, posBefore ? posBefore.hitCls : '-');

        // 关键：先滚到页面底部，再测面板是否还在原位
        const posAfter = await page.evaluate(() => {
            const hosts = Array.prototype.slice.call(document.querySelectorAll('#stage > div'));
            const host = hosts.filter((el) => getComputedStyle(el).display !== 'none').pop();
            // 页面拆成位移层(host) + 滚动层(.mp-scroll)，这里要滚里面那层
            const scroller = host.querySelector('.mp-scroll');
            scroller.style.paddingBottom = '1200px';
            scroller.scrollTop = scroller.scrollHeight;
            return new Promise((resolve) => {
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        const panel = document.querySelector('.cf-panel');
                        const pr = panel.getBoundingClientRect();
                        const cx = Math.round(pr.left + pr.width / 2);
                        const cy = Math.round(pr.top + pr.height / 2);
                        const hit = document.elementFromPoint(cx, cy);
                        resolve({
                            panel: [Math.round(pr.left), Math.round(pr.top), Math.round(pr.right), Math.round(pr.bottom)],
                            scrollTop: scroller.scrollTop,
                            hitInside: !!(hit && (hit === panel || panel.contains(hit))),
                            hitCls: hit ? String(hit.className).slice(0, 30) : '(null)',
                        });
                    });
                });
            });
        });

        check('滚动确实发生了', posAfter.scrollTop > 0, 'scrollTop ' + posAfter.scrollTop);
        check('滚到底后面板位置不变（不跟滚）', posBefore && posAfter.panel.join() === posBefore.panel.join(), (posBefore ? posBefore.panel.join() : '?') + ' → ' + posAfter.panel.join());
        check('滚到底后面板仍能点中', posAfter.hitInside, posAfter.hitCls);
    }

    /* ---------- 4. 抑制网页特有的拖拽与长按菜单 ---------- */
    console.log('\n[全局] 拖拽与长按抑制');
    const drag = await page.evaluate(async () => {
        const icons = Array.prototype.slice.call(document.querySelectorAll('#tabbar img'));
        const iconCs = icons.length ? getComputedStyle(icons[0]) : null;
        // -webkit-touch-callout 只有 iOS WebKit 认，桌面 Chrome 会丢弃这条声明，
        // getComputedStyle 读不到，所以按样式源码校验。
        let cssText = '';
        try {
            const res = await fetch('runtime/shell.css');
            cssText = res.ok ? await res.text() : '';
        } catch (e) {
            cssText = '';
        }
        return {
            iconCount: icons.length,
            allNoDrag: icons.every((el) => el.getAttribute('draggable') === 'false'),
            cssHasCalloutNone: /-webkit-touch-callout\s*:\s*none/.test(cssText),
            cssImgNoDrag: /-webkit-user-drag\s*:\s*none/.test(cssText),
            iconDrag: iconCs ? iconCs.webkitUserDrag || iconCs['-webkit-user-drag'] : '(无图标)',
        };
    });

    check('tab 栏图标全部禁止拖拽', drag.iconCount > 0 && drag.allNoDrag, `${drag.iconCount} 个图标`);
    check('全局长按不弹系统菜单', drag.cssHasCalloutNone, drag.cssHasCalloutNone ? 'shell.css 已声明' : '未找到声明');
    check('图片不可拖出', drag.iconDrag === 'none' && drag.cssImgNoDrag, drag.iconDrag || '(未设置)');

    check('无脚本运行时错误', errs.length === 0, errs.join(' | '));

    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
    if (issues.length) {
        console.log('\n需要处理：');
        issues.forEach((m) => console.log('  - ' + m));
    }
    await browser.close();
    process.exit(fail === 0 ? 0 : 1);
})();
