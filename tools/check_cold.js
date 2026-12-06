'use strict';

/**
 * 冷启动二次验证：先带 sharecode 打开（Service Worker 装好），
 * 再在同一浏览器里直接打开不带 query 的入口 —— 等价于从桌面图标点开。
 * 期望：Service Worker 缓存兜底，返回 200 并渲染出内容。
 */

const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const BASE = 'https://trip-ledger-web.app.workbuddy.host';
const CODE = '2KBPTBZRK3';

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--no-sandbox'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

    console.log('--- 第一次：带 sharecode，安装 Service Worker ---');
    const first = await page.goto(BASE + '/?sharecode=' + CODE, { waitUntil: 'networkidle0' });
    console.log('HTTP', first.status());
    const swState = await page.evaluate(async () => {
        for (let i = 0; i < 40; i += 1) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg && reg.active && reg.active.state === 'activated') return 'activated';
            await new Promise((r) => setTimeout(r, 250));
        }
        const reg = await navigator.serviceWorker.getRegistration();
        return reg ? 'not-activated' : 'none';
    });
    console.log('SW  ', swState);

    await new Promise((r) => setTimeout(r, 1200));

    console.log('--- 第二次：不带 query（桌面图标冷启动） ---');
    const second = await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
    console.log('HTTP', second.status());
    await new Promise((r) => setTimeout(r, 1500));
    const body = await page.evaluate(() => {
        const host = document.querySelector('#stage > div');
        return {
            title: document.getElementById('navbarTitle') ? document.getElementById('navbarTitle').textContent : null,
            nodes: host ? host.querySelectorAll('*').length : 0,
            text: host ? host.innerText.replace(/\n+/g, ' | ').slice(0, 90) : '',
        };
    });
    console.log('BODY', JSON.stringify(body));

    await browser.close();
})();
