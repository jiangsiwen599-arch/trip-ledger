const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';

const SEED = () => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const day = (off) => {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + off);
        return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
    };
    const legs = [];
    for (let i = 0; i < 14; i += 1) {
        legs.push({
            id: 's' + i,
            date: day(-i),
            category: i % 3 === 0 ? 'taxi' : i % 3 === 1 ? 'meal' : 'hotel',
            amountCents: 3000 + i * 120,
            city: '渭南',
            note: '第 ' + (i + 1) + ' 笔',
            photoCount: 0,
            createdAt: 100 + i,
            updatedAt: 100 + i,
        });
    }
    wx.setStorageSync('ledger.legs.v1', legs);
};

(async () => {
    const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
    const p = await b.newPage();
    await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await p.goto('http://127.0.0.1:8123/', { waitUntil: 'networkidle0' });
    await p.evaluate(SEED);
    await new Promise((r) => setTimeout(r, 1200));
    await p.reload({ waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 1800));

    // 先选一个月份，验证切页后筛选不丢
    await p.evaluate(() => {
        document.querySelector('.fb-month').click();
    });
    await new Promise((r) => setTimeout(r, 500));
    await p.evaluate(() => {
        const cells = Array.from(document.querySelectorAll('.sp-cell'));
        // 挑一个有数据的月份，空月份筛完没法验证滚动
        const target = cells.find((el) => el.textContent.indexOf('笔') > 0);
        if (target) {
            target.click();
        }
    });
    await new Promise((r) => setTimeout(r, 900));

    const before = await p.evaluate(() => {
        const host = document.querySelector('#stage > div');
        host.scrollTop = 260;
        return { top: host.scrollTop, scrollH: host.scrollHeight, clientH: host.clientHeight };
    });

    await p.evaluate(() => {
        const tabs = Array.from(document.querySelectorAll('#tabbar .tab-item'));
        tabs[tabs.length - 1].click();
    });
    await new Promise((r) => setTimeout(r, 900));

    await p.evaluate(() => {
        const tabs = Array.from(document.querySelectorAll('#tabbar .tab-item'));
        tabs[0].click();
    });
    await new Promise((r) => setTimeout(r, 1200));

    const after = await p.evaluate(() => {
        const host = document.querySelector('#stage > div');
        const monthText = (document.querySelector('.fb-month-text') || {}).textContent || '';
        return { top: host.scrollTop, chips: [monthText.trim()] };
    });

    console.log('切换前', JSON.stringify(before));
    console.log('切换后 scrollTop =', after.top, '高亮胶囊 =', JSON.stringify(after.chips));
    console.log(before.top > 0 && Math.abs(after.top - before.top) < 30 ? 'PASS 滚动位置保持' : 'FAIL 滚动位置丢失');
    await b.close();
})();
