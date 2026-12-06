const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';

const SEED = () => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ymd = (off) => {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + off);
        return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
    };
    const legs = [];
    for (let i = 0; i < 20; i += 1) {
        legs.push({
            id: 'c' + i,
            date: ymd(-i),
            category: 'taxi',
            amountCents: 2000,
            city: '渭南',
            note: '第 ' + i,
            photoCount: 0,
            createdAt: i,
            updatedAt: i,
        });
    }
    wx.setStorageSync('ledger.legs.v1', legs);
    wx.setStorageSync('ledger.settings.v1', {
        subsidyPerDayCents: 8000,
        autoSubsidy: { on: true, place: '渭南', startDate: ymd(-30), endDate: '', skipDates: [], skipHolidays: true },
    });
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

    const beforeCount = await p.evaluate(() => (wx.getStorageSync('ledger.legs.v1') || []).length);

    // 进「我的」
    await p.evaluate(() => {
        const tabs = Array.from(document.querySelectorAll('#tabbar .tab-item'));
        tabs[tabs.length - 1].click();
    });
    await new Promise((r) => setTimeout(r, 1000));

    // 点「清空数据」
    const opened = await p.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('.link-row, .row-title'));
        const target = rows.find((el) => el.textContent.indexOf('清空数据') >= 0);
        if (!target) return false;
        target.click();
        return true;
    });
    await new Promise((r) => setTimeout(r, 500));

    // 确认
    const confirmed = await p.evaluate(() => {
        const btn = document.querySelector('.cf-btn-ok');
        if (!btn) return false;
        btn.click();
        return true;
    });
    await new Promise((r) => setTimeout(r, 900));

    // 切回首页（会触发自动补贴回填）
    await p.evaluate(() => {
        const tabs = Array.from(document.querySelectorAll('#tabbar .tab-item'));
        tabs[0].click();
    });
    await new Promise((r) => setTimeout(r, 1500));

    const after = await p.evaluate(() => {
        const legs = wx.getStorageSync('ledger.legs.v1') || [];
        return {
            count: legs.length,
            autoCount: legs.filter((l) => l.auto).length,
            dates: legs.slice(0, 3).map((l) => l.date),
        };
    });

    console.log('清空前', beforeCount, '笔');
    console.log('点击清空', opened, '确认', confirmed);
    console.log('清空后', JSON.stringify(after));
    const ok = after.count <= 1;
    console.log(ok ? 'PASS 确实清掉了（最多剩今天 1 笔自动补贴）' : 'FAIL 清空后又被自动补贴灌回来了');
    await b.close();
})();
