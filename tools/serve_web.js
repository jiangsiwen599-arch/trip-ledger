'use strict';

/**
 * 本地预览服务器（仅开发用）
 * 用法：node tools/serve_web.js [port]
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', 'web');
const PORT = Number(process.argv[2] || 8123);

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
};

const server = http.createServer(function (req, res) {
    let pathname = decodeURIComponent((req.url || '/').split('?')[0]);
    if (pathname === '/') {
        pathname = '/index.html';
    }

    const file = path.join(ROOT, pathname);
    if (!file.startsWith(ROOT)) {
        res.writeHead(403);
        res.end('forbidden');
        return;
    }

    fs.readFile(file, function (err, data) {
        if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('not found: ' + pathname);
            return;
        }
        res.writeHead(200, {
            'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
            'Cache-Control': 'no-store',
        });
        res.end(data);
    });
});

server.listen(PORT, '127.0.0.1', function () {
    console.log('预览地址 http://127.0.0.1:' + PORT + '/');
});
