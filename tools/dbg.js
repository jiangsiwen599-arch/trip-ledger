'use strict';

const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8123/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--no-sandbox'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    page.on('console', (m) => console.log('[' + m.type() + ']', m.text()));

    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await page.evaluate(() => window.indexedDB.deleteDatabase('trip-ledger-db'));
    await page.reload({ waitUntil: 'networkidle0' });
    await wait(700);

    await page.evaluate(() => MP.router.navigateTo('/pages/entry/entry'));
    await wait(500);

    const result = await page.evaluate(() => {
        const entry = MP.stack[MP.stack.length - 1];
        const inst = entry.inst;
        inst.setData({ amount: '38.5' });
        const out = { before: { amount: inst.data.amount, category: inst.data.category, date: inst.data.date, saving: inst.data.saving } };
        try {
            const built = inst.buildPayload();
            out.built = { data: built.data, error: built.error };
        } catch (e) {
            out.buildError = e.message + '\n' + e.stack;
        }
        try {
            inst.handleSave();
            out.saved = true;
        } catch (e) {
            out.saveError = e.message + '\n' + e.stack;
        }
        out.after = { saving: inst.data.saving, legs: (wx.getStorageSync('ledger.legs.v1') || []).length };
        out.stack = MP.stack.map((e) => e.name);
        return out;
    });

    console.log(JSON.stringify(result, null, 2));
    await browser.close();
}

main();
