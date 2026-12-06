'use strict';

/**
 * 交互冒烟测试：真点真跑，验证 Web 版的可用性
 * 重点覆盖小程序里最容易坏的三件事：选择器展开、类别切换、保存
 */

const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8123/';
const OUT = path.join(__dirname, '..', 'shots');

let pass = 0;
let fail = 0;

function check(name, ok, detail) {
    if (ok) {
        pass += 1;
        console.log('  ok   ' + name);
    } else {
        fail += 1;
        console.log('  FAIL ' + name + (detail ? ' → ' + detail : ''));
    }
}

const wait = function (ms) {
    return new Promise(function (r) {
        setTimeout(r, ms);
    });
};

async function main() {
    fs.mkdirSync(OUT, { recursive: true });

    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

    const errors = [];
    page.on('pageerror', function (err) {
        errors.push(err.message);
    });
    page.on('console', function (msg) {
        if (msg.type() === 'error' && msg.text().indexOf('404') < 0) {
            errors.push(msg.text());
        }
    });

    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await page.evaluate(function () {
        window.indexedDB.deleteDatabase('trip-ledger-db');
    });
    await page.reload({ waitUntil: 'networkidle0' });
    await wait(700);

    const inst = function () {
        return page.evaluate(function () {
            var entry = MP.stack[MP.stack.length - 1];
            return { name: entry.name, data: JSON.parse(JSON.stringify(entry.inst.data)) };
        });
    };

    /* ---------- 1. 打开记一笔 ---------- */
    console.log('\n[1] 进入记一笔');
    await page.evaluate(function () {
        MP.router.navigateTo('/pages/entry/entry');
    });
    await wait(500);
    let state = await inst();
    check('页面栈顶是 entry', state.name === 'entry', state.name);

    /* ---------- 2. 点日期行展开日历 ---------- */
    console.log('\n[2] 日期选择器');
    await page.click('.frow[data-field="date"]');
    await wait(350);
    state = await inst();
    check('点日期行后 dp.show 为真', !!(state.data.dp && state.data.dp.show), JSON.stringify(state.data.dp));

    const panelBox = await page.evaluate(function () {
        var el = document.querySelector('.pk-inline');
        if (!el) {
            return null;
        }
        var box = el.getBoundingClientRect();
        return { w: Math.round(box.width), h: Math.round(box.height), top: Math.round(box.top), days: el.querySelectorAll('.pk-cell').length };
    });
    check('日历面板已插入 DOM', !!panelBox, '未找到 .pk-inline');
    check('面板有高度（未塌缩）', panelBox && panelBox.h > 100, panelBox ? JSON.stringify(panelBox) : '');
    check('日历格子数量正常', panelBox && panelBox.days >= 28, panelBox ? String(panelBox.days) : '');

    await page.screenshot({ path: path.join(OUT, 'calendar.png') });

    // 点一个可选的日期
    const picked = await page.evaluate(function () {
        var cells = Array.prototype.slice.call(document.querySelectorAll('.pk-cell'));
        var target = cells.filter(function (el) {
            return !el.classList.contains('pk-cell-out') && el.dataset.date;
        })[3];
        if (!target) {
            return null;
        }
        var value = target.dataset.date;
        target.click();
        return value;
    });
    await wait(350);
    state = await inst();
    check('点日历格子写回日期', !!picked && state.data.date === picked, '点击=' + picked + ' 实际=' + state.data.date);
    check('选完面板收起', !state.data.dp || !state.data.dp.show, JSON.stringify(state.data.dp));

    /* ---------- 3. 切换类别 ---------- */
    console.log('\n[3] 类别切换');
    await page.evaluate(function () {
        var cells = Array.prototype.slice.call(document.querySelectorAll('.cat'));
        var hotel = cells.filter(function (el) {
            return el.dataset.key === 'hotel';
        })[0];
        hotel.click();
    });
    await wait(300);
    state = await inst();
    check('切到住宿', state.data.category === 'hotel', state.data.category);
    check('住宿分支显示', state.data.isHotel === true, String(state.data.isHotel));
    check('出现晚数字段', String(state.data.nights || '').length > 0, String(state.data.nights));

    const hotelFields = await page.evaluate(function () {
        var labels = Array.prototype.slice.call(document.querySelectorAll('.flabel')).map(function (el) {
            return el.textContent.trim();
        });
        return labels;
    });
    check('住宿表单含「晚数」', hotelFields.join(',').indexOf('晚数') > -1, hotelFields.join(','));
    check('住宿表单含「每晚」', hotelFields.join(',').indexOf('每晚') > -1, hotelFields.join(','));

    /* ---------- 4. 输入金额与备注 ---------- */
    console.log('\n[4] 输入');
    await page.evaluate(function () {
        var cells = Array.prototype.slice.call(document.querySelectorAll('.cat'));
        var taxi = cells.filter(function (el) {
            return el.dataset.key === 'taxi';
        })[0];
        taxi.click();
    });
    await wait(250);

    await page.click('.amount-input');
    await page.type('.amount-input', '38.5');
    await wait(250);
    state = await inst();
    check('金额写入 data', state.data.amount === '38.5', state.data.amount);

    const typed = await page.evaluate(function () {
        return document.querySelector('.amount-input').value;
    });
    check('输入框保留用户输入（未被打断）', typed === '38.5', typed);

    await page.evaluate(function () {
        var inputs = Array.prototype.slice.call(document.querySelectorAll('.finput'));
        var note = inputs.filter(function (el) {
            return el.dataset.field === 'note';
        })[0];
        if (note) {
            note.focus();
        }
    });
    const focusedAlive = await page.evaluate(function () {
        return document.activeElement ? document.activeElement.dataset.field : null;
    });
    check('聚焦输入框后焦点未被重建冲掉', focusedAlive === 'note', String(focusedAlive));

    /* ---------- 5. 保存 ---------- */
    console.log('\n[5] 保存');
    // 打车必须填终点，业务校验会拦
    await page.evaluate(function () {
        var entry = MP.stack[MP.stack.length - 1];
        entry.inst.setData({ toPlace: '中心医院' });
    });
    await wait(200);
    await page.click('.btn-primary.save');
    await wait(900);
    const after = await page.evaluate(function () {
        return {
            stack: MP.stack.map(function (e) {
                return e.name;
            }),
            legs: wx.getStorageSync('ledger.legs.v1') || [],
        };
    });
    check('保存后返回上一页', after.stack.indexOf('entry') < 0, JSON.stringify(after.stack));
    check('流水里多了一笔', after.legs.length === 1, '共 ' + after.legs.length + ' 笔');
    check(
        '金额按分存储',
        after.legs[0] && after.legs[0].amountCents === 3850,
        after.legs[0] ? String(after.legs[0].amountCents) : '无记录'
    );
    check('类别正确', after.legs[0] && after.legs[0].category === 'taxi', after.legs[0] ? after.legs[0].category : '');

    /* ---------- 6. tab 切换 ---------- */
    console.log('\n[6] tab 切换');
    await page.evaluate(function () {
        var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab-item'));
        tabs[1].click();
    });
    await wait(600);
    const tabState = await page.evaluate(function () {
        return {
            title: document.getElementById('navbarTitle').textContent,
            active: document.querySelectorAll('.tab-item-on').length,
            nodes: document.querySelector('#stage > div').querySelectorAll('*').length,
            text: document.querySelector('#stage > div').innerText.replace(/\n+/g, ' | '),
        };
    });
    check('切到报销页', tabState.title === '报销', tabState.title);
    check('只有一个 tab 高亮', tabState.active === 1, String(tabState.active));
    check('报销页列出刚记的那笔', /38\.50|待打包/.test(tabState.text), tabState.text.slice(0, 90));

    /* ---------- 7. 首页可重入 ---------- */
    console.log('\n[7] 回到首页');
    await page.evaluate(function () {
        document.querySelectorAll('.tab-item')[0].click();
    });
    await wait(600);
    const home = await page.evaluate(function () {
        var host = document.querySelector('#stage > div');
        return { text: host.innerText, nodes: host.querySelectorAll('*').length };
    });
    check('首页出现刚才那笔', home.text.indexOf('38.50') > -1, home.text.slice(0, 120));
    check('首页节点数正常', home.nodes > 20, String(home.nodes));

    await page.screenshot({ path: path.join(OUT, 'index-after.png') });

    if (errors.length) {
        console.log('\n--- 运行期错误 ---');
        Array.from(new Set(errors)).forEach(function (line) {
            console.log(line);
        });
    }

    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
    await browser.close();
    process.exit(fail ? 1 : 0);
}

main().catch(function (err) {
    console.error('异常', err);
    process.exit(1);
});
