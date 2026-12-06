'use strict';

/**
 * 播种测试数据并批量截图
 * 用法：node tools/shot_all.js
 */

const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8123/';
const OUT = path.join(__dirname, '..', 'shots');

/* ---------- 种子数据：11/18 - 12/06 渭南驻场，25 笔，够触发单据分页 ---------- */

function buildLegs() {
    const legs = [];
    let seq = 0;

    function push(data) {
        seq += 1;
        const ts = new Date(data.date + 'T09:00:00').getTime() + seq * 1000;
        legs.push(
            Object.assign(
                {
                    id: 'l_seed' + seq,
                    photoCount: 0,
                    createdAt: ts,
                    updatedAt: ts,
                    city: '渭南',
                },
                data
            )
        );
    }

    const start = new Date(2026, 10, 18);
    const end = new Date(2026, 11, 6);

    // 每天一笔驻场补贴（本地日期，不能用 toISOString —— 东八区会少一天）
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const date =
            d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        push({
            date: date,
            category: 'subsidy',
            amountCents: 10000,
            days: 1,
            perDayCents: 10000,
            note: '',
        });
    }

    push({
        date: '2026-11-18',
        category: 'train',
        amountCents: 55300,
        note: '',
        fromPlace: '郑州东',
        toPlace: '渭南',
        vehicleNo: 'G1874',
        photoCount: 1,
    });
    push({
        date: '2026-11-18',
        category: 'taxi',
        amountCents: 3200,
        note: '车站到医院',
        fromPlace: '渭南站',
        toPlace: '中心医院',
    });
    push({
        date: '2026-11-18',
        category: 'hotel',
        amountCents: 90000,
        nights: 5,
        unitPriceCents: 18000,
        endDate: '2026-11-23',
        hotelName: '如家渭南站店',
        photoCount: 1,
    });
    push({
        date: '2026-11-20',
        category: 'meal',
        amountCents: 3800,
        note: '晚饭 面',
    });
    push({
        date: '2026-11-24',
        category: 'housing',
        amountCents: 450000,
        note: '12 月房租（一次性预付）',
    });
    push({
        date: '2026-11-28',
        category: 'other',
        amountCents: 6800,
        note: '快递 寄报告',
    });
    push({
        date: '2026-12-02',
        category: 'taxi',
        amountCents: 2600,
        note: '医院到住处',
        fromPlace: '中心医院',
        toPlace: '住处',
    });

    return legs;
}

async function main() {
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
        if (msg.type() === 'error' || msg.type() === 'warning') {
            logs.push('[' + msg.type() + '] ' + msg.text());
        }
    });
    page.on('pageerror', function (err) {
        logs.push('[pageerror] ' + err.message);
    });

    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await page.evaluate(function () {
        window.indexedDB.deleteDatabase('trip-ledger-db');
    });
    await page.reload({ waitUntil: 'networkidle0' });

    // 写入种子
    const legs = buildLegs();
    await page.evaluate(
        function (data) {
            wx.setStorageSync('ledger.legs.v1', data.legs);
            wx.setStorageSync('ledger.reports.v1', data.reports);
            wx.setStorageSync('ledger.settings.v1', data.settings);
            MP.storage.flushNow();
        },
        {
            legs: legs,
            reports: [
                {
                    id: 'r_seed1',
                    from: '2026-11-18',
                    to: '2026-12-06',
                    title: '11/18 — 12/06 差旅费',
                    legIds: legs.map(function (leg) {
                        return leg.id;
                    }),
                    totalCents: legs.reduce(function (sum, leg) {
                        return sum + leg.amountCents;
                    }, 0),
                    status: 'draft',
                    createdAt: Date.now(),
                },
            ],
            settings: {
                ownerName: '花开花落',
                department: '检验科',
                homeBase: '郑州',
                subsidyPerDayCents: 10000,
                autoSubsidy: { on: true, place: '渭南', startDate: '2026-11-18', endDate: '', skipDates: [] },
                reminder: { on: true, time: '20:00', cycle: 'day', every: 1, startDate: '', endDate: '' },
            },
        }
    );

    await new Promise(function (r) {
        setTimeout(r, 300);
    });
    await page.reload({ waitUntil: 'networkidle0' });
    await new Promise(function (r) {
        setTimeout(r, 800);
    });

    const cases = [
        { name: 'index', url: 'index', tab: true },
        { name: 'entry', url: 'pages/entry/entry', tab: false },
        { name: 'reports', url: 'reports', tab: true },
        { name: 'report', url: 'pages/report/report?id=r_seed1', tab: false },
        { name: 'period', url: 'pages/period/period', tab: false },
        { name: 'stats', url: 'pages/stats/stats', tab: false },
        { name: 'settings', url: 'settings', tab: true },
    ];

    for (const item of cases) {
        await page.evaluate(
            function (target) {
                while (MP.stack.length) {
                    var entry = MP.stack.pop();
                    if (entry && entry.host && entry.host.parentNode) {
                        entry.host.parentNode.removeChild(entry.host);
                    }
                }
                if (target.tab) {
                    MP.router.switchTab(target.url);
                } else {
                    MP.router.navigateTo('/' + target.url);
                }
            },
            { url: item.url, tab: item.tab }
        );

        await new Promise(function (r) {
            setTimeout(r, item.name === 'report' ? 900 : 500);
        });

        const info = await page.evaluate(function () {
            var host = document.querySelector('#stage > div');
            return {
                title: document.getElementById('navbarTitle').textContent,
                nodes: host ? host.querySelectorAll('*').length : 0,
                height: host ? host.scrollHeight : 0,
                text: host ? host.innerText.replace(/\n+/g, ' | ').slice(0, 260) : '',
            };
        });

        await page.screenshot({ path: path.join(OUT, item.name + '.png') });
        console.log(item.name.padEnd(9), 'nodes=' + String(info.nodes).padEnd(5), 'h=' + String(info.height).padEnd(6), info.title);
        console.log('           ', info.text);
    }

    // 单据第 2 页
    await page.evaluate(function () {
        while (MP.stack.length) {
            var entry = MP.stack.pop();
            if (entry && entry.host && entry.host.parentNode) {
                entry.host.parentNode.removeChild(entry.host);
            }
        }
        MP.router.navigateTo('/pages/report/report?id=r_seed1');
    });
    await new Promise(function (r) {
        setTimeout(r, 900);
    });
    await page.evaluate(function () {
        var entry = MP.stack[MP.stack.length - 1];
        entry.inst.handleNextPage();
    });
    await new Promise(function (r) {
        setTimeout(r, 500);
    });
    await page.screenshot({ path: path.join(OUT, 'report-p2.png') });
    console.log('report-p2 已截图');

    if (logs.length) {
        console.log('\n--- 控制台 ---');
        Array.from(new Set(logs)).forEach(function (line) {
            console.log(line);
        });
    } else {
        console.log('\n--- 控制台无错误 ---');
    }

    await browser.close();
}

main().catch(function (err) {
    console.error('失败', err);
    process.exit(1);
});
