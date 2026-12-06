const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';

const SEED = () => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ymd = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    wx.setStorageSync('ledger.legs.v1', [
        { id: 'e1', date: ymd, category: 'taxi', amountCents: 3000, city: '渭南', note: '打车', photoCount: 0, createdAt: 1, updatedAt: 1 },
    ]);
};

async function drag(page, fromX, toX, y) {
    await page.evaluate(
        ({ fromX, toX, y }) => {
            const el = document.getElementById('stage');
            const touch = (x, target) =>
                new Touch({ identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y });
            const start = new CustomEvent('touchstart', { bubbles: true, cancelable: true });
            start.touches = [touch(fromX, el)];
            start.changedTouches = start.touches;
            el.dispatchEvent(start);
            for (let i = 1; i <= 6; i += 1) {
                const x = fromX + ((toX - fromX) * i) / 6;
                const move = new CustomEvent('touchmove', { bubbles: true, cancelable: true });
                move.touches = [touch(x, el)];
                move.changedTouches = move.touches;
                el.dispatchEvent(move);
            }
            const end = new CustomEvent('touchend', { bubbles: true, cancelable: true });
            end.touches = [];
            end.changedTouches = [touch(toX, el)];
            el.dispatchEvent(end);
        },
        { fromX, toX, y }
    );
}

(async () => {
    const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
    const p = await b.newPage();
    await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await p.goto('http://127.0.0.1:8123/', { waitUntil: 'networkidle0' });
    await p.evaluate(SEED);
    await new Promise((r) => setTimeout(r, 1000));
    await p.reload({ waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 1600));

    // 打开记账二级页
    await p.evaluate(() => {
        const row = document.querySelector('.row');
        if (row) {
            row.click();
        } else {
            document.querySelector('.btn-primary').click();
        }
    });
    await new Promise((r) => setTimeout(r, 1200));

    const measure = () =>
        p.evaluate(() => {
            const bar = document.querySelector('.actions');
            if (!bar) {
                return null;
            }
            const r = bar.getBoundingClientRect();
            return { top: Math.round(r.top), left: Math.round(r.left), bottom: Math.round(r.bottom) };
        });

    const before = await measure();

    // 拖一半就松手（放弃返回）
    await drag(p, 12, 60, 420);
    await new Promise((r) => setTimeout(r, 500));
    const after = await measure();

    // 反向验证：把滚动层自己也位移（旧结构），按钮条应当漂走
    const drift = await p.evaluate(() => {
        const scroller = document.querySelector('.mp-scroll');
        const bar = document.querySelector('.actions');
        if (!scroller || !bar) return null;
        const t0 = Math.round(bar.getBoundingClientRect().top);
        scroller.style.transform = 'translateX(0px)';
        scroller.scrollTop = 300;
        const t1 = Math.round(bar.getBoundingClientRect().top);
        scroller.style.transform = '';
        scroller.scrollTop = 0;
        return { t0, t1 };
    });


    // 再拖到该返回的距离
    await drag(p, 12, 200, 420);
    await new Promise((r) => setTimeout(r, 600));
    const wentBack = await p.evaluate(() => document.querySelectorAll('#stage > div').length);

    console.log('拖前', JSON.stringify(before));
    console.log('放弃后', JSON.stringify(after));
    console.log('现在页面层数', wentBack);

    const okBar = before && after && Math.abs(before.top - after.top) <= 2;
    console.log(okBar ? 'PASS 按钮条回到原位' : 'FAIL 按钮条位置漂移');
    console.log('反向验证（滚动层带 transform，滚 300px）', JSON.stringify(drift));
    if (drift && Math.abs(drift.t0 - drift.t1) > 2) {
        console.log('反向验证通过：说明旧结构确实会让按钮条漂移');
    }
    await b.close();
})();
