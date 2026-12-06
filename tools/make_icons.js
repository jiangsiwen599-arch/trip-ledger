'use strict';

/**
 * 生成桌面图标（iOS 主屏 / PWA）
 * 用本机 Chrome 渲染 SVG 再截图，避免引入图形库依赖
 */

const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe';
const OUT = path.resolve(__dirname, '..', 'web', 'assets');

const SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4da3ff"/>
      <stop offset="1" stop-color="#007aff"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" fill="url(#g)"/>
  <g fill="#ffffff">
    <text x="256" y="345" font-size="310" font-weight="600" text-anchor="middle"
          font-family="-apple-system, 'SF Pro Display', 'PingFang SC', sans-serif">¥</text>
  </g>
</svg>`;

const SIZES = [
    { name: 'icon-180.png', size: 180 },
    { name: 'icon-192.png', size: 192 },
    { name: 'icon-512.png', size: 512 },
];

async function main() {
    fs.mkdirSync(OUT, { recursive: true });

    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--no-sandbox'],
    });

    for (const item of SIZES) {
        const page = await browser.newPage();
        await page.setViewport({ width: item.size, height: item.size, deviceScaleFactor: 1 });
        const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;overflow:hidden">${SVG.replace(
            'width="512" height="512"',
            `width="${item.size}" height="${item.size}"`
        )}</body></html>`;
        await page.setContent(html, { waitUntil: 'load' });
        await page.screenshot({ path: path.join(OUT, item.name), omitBackground: false });
        await page.close();
        console.log('生成 ' + item.name + ' ' + item.size + 'px');
    }

    await browser.close();
}

main().catch(function (err) {
    console.error(err);
    process.exit(1);
});
