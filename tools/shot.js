'use strict';

/**
 * 用本机 Chrome 打开 Web 版并截图 + 收集控制台错误
 * 用法：node tools/shot.js [页面名] [输出名]
 */

const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8123/';
const OUT = path.join(__dirname, '..', 'shots');

async function main() {
    const target = process.argv[2] || '';
    const name = process.argv[3] || 'index';

    fs.mkdirSync(OUT, { recursive: true });

    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

    const logs = [];
    page.on('console', function (msg) {
        logs.push('[' + msg.type() + '] ' + msg.text());
    });
    page.on('pageerror', function (err) {
        logs.push('[pageerror] ' + err.message);
    });

    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await new Promise(function (r) {
        setTimeout(r, 900);
    });

    if (target) {
        await page.evaluate(function (t) {
            window.MP.router.navigateTo('/' + t);
        }, target);
        await new Promise(function (r) {
            setTimeout(r, 900);
        });
    }

    const info = await page.evaluate(function () {
        var stage = document.getElementById('stage');
        var host = stage ? stage.querySelector('div') : null;
        return {
            title: document.getElementById('navbarTitle').textContent,
            hosts: stage ? stage.children.length : 0,
            nodes: host ? host.querySelectorAll('*').length : 0,
            text: host ? host.innerText.slice(0, 600) : '',
            scrollHeight: host ? host.scrollHeight : 0,
            clientHeight: host ? host.clientHeight : 0,
            tabs: document.querySelectorAll('.tab-item').length,
        };
    });

    const file = path.join(OUT, name + '.png');
    await page.screenshot({ path: file });

    console.log(JSON.stringify(info, null, 2));
    if (logs.length) {
        console.log('--- 控制台 ---');
        logs.forEach(function (line) {
            console.log(line);
        });
    } else {
        console.log('--- 控制台无输出 ---');
    }
    console.log('截图 ' + file);

    await browser.close();
}

main().catch(function (err) {
    console.error('失败', err);
    process.exit(1);
});
