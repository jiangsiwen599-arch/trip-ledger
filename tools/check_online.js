'use strict';

/**
 * 线上 PWA 验收。
 * 重点不是「页面能打开」，而是「加到主屏后还能打开」：
 * 发布平台要求静态资源带 sharecode，所以要确认凭据是否以 cookie 形式落住，
 * 否则从桌面图标冷启动会 403。
 */

const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const BASE = 'https://trip-ledger-web.app.workbuddy.host';
const CODE = '2KBPTBZRK3';
const URL = BASE + '/?sharecode=' + CODE;

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--no-sandbox'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

    const logs = [];
    const netFail = [];
    page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
    page.on('console', (m) => {
        if (m.type() === 'error') logs.push('[error] ' + m.text());
    });
    page.on('response', (r) => {
        if (r.status() >= 400) netFail.push(r.status() + ' ' + r.url());
    });

    await page.goto(URL, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 2500));

    const info = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();

        const manifestLink = document.querySelector('link[rel="manifest"]');
        const touchIcon = document.querySelector('link[rel="apple-touch-icon"]');

        let manifestStatus = 'no-link';
        let manifest = null;
        if (manifestLink) {
            const res = await fetch(manifestLink.getAttribute('href'));
            manifestStatus = res.status;
            if (res.ok) {
                manifest = await res.json();
            }
        }

        // 模拟从桌面图标冷启动：不带 query 请求入口与子资源
        const cold = {};
        for (const p of ['index.html', 'gen/pages.js', 'manifest.webmanifest']) {
            try {
                const res = await fetch(p, { cache: 'no-store' });
                cold[p] = res.status;
            } catch (e) {
                cold[p] = 'fail';
            }
        }

        const host = document.querySelector('#stage > div');
        return {
            title: document.getElementById('navbarTitle').textContent,
            nodes: host ? host.querySelectorAll('*').length : 0,
            text: host ? host.innerText.replace(/\n+/g, ' | ').slice(0, 110) : '',
            sw: reg ? (reg.active ? 'active' : reg.installing ? 'installing' : 'waiting') : 'none',
            manifestHref: manifestLink ? manifestLink.getAttribute('href') : null,
            manifestStatus: manifestStatus,
            manifestName: manifest && manifest.name,
            icons: manifest && manifest.icons ? manifest.icons.length : 0,
            display: manifest && manifest.display,
            startUrl: manifest && manifest.start_url,
            touchIcon: touchIcon ? touchIcon.getAttribute('href') : null,
            coldNoQuery: cold,
            tabbar: document.querySelectorAll('.tab-item').length,
        };
    });

    const cookies = await page.cookies(BASE);
    const sessionCookie = cookies.filter((c) => {
        const name = (c.name || '').toLowerCase();
        return name.indexOf('share') >= 0 || name.indexOf('session') >= 0 || name.indexOf('auth') >= 0 || name.indexOf('token') >= 0;
    });

    console.log(JSON.stringify(info, null, 2));
    console.log('--- 凭据 cookie ---');
    console.log(sessionCookie.map((c) => c.name + ' (expires ' + (c.expires > 0 ? new Date(c.expires * 1000).toISOString().slice(0, 10) : 'session') + ')').join('\n') || '（无）');
    const fails = Array.from(new Set(netFail)).filter((u) => u.indexOf('sharecode') < 0);
    if (fails.length) console.log('--- 4xx/5xx ---\n' + fails.join('\n'));
    if (logs.length) console.log('--- 控制台 ---\n' + Array.from(new Set(logs)).join('\n'));

    await page.screenshot({ path: 'shots/online.png' });
    await browser.close();
})();
