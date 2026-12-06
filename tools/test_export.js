/**
 * 导出链路测试
 *
 * 重点只有一个：写进文件的内容必须就是 CSV 原文，
 * 不能是它的 base64 —— 上一版就是这里错了，用户拿到的是
 * 「77u/5pel5pyf…」这种串，Excel 根本打不开。
 */

const path = require('path');

const exporter = require(path.resolve(__dirname, '../app/utils/exporter.js'));
const exportFile = require(path.resolve(__dirname, '../app/utils/export-file.js'));

let passed = 0;
let failed = 0;

function check(name, ok, detail) {
    if (ok) {
        passed += 1;
        console.log('  PASS ' + name);
    } else {
        failed += 1;
        console.log('  FAIL ' + name + (detail ? '  -> ' + detail : ''));
    }
}

const legs = [
    {
        id: 'a',
        date: '2026-12-06',
        category: 'subsidy',
        amountCents: 4500,
        days: 1,
        perDayCents: 4500,
        city: '渭南',
        note: '驻场补贴（自动）',
        auto: true,
        photoCount: 0,
        createdAt: 1,
    },
    {
        id: 'b',
        date: '2026-12-05',
        category: 'train',
        amountCents: 12345,
        note: 'G1234 二等座, 含"保险"',
        city: '西安',
        fromPlace: '渭南',
        invoiceNo: '0012',
        photoCount: 2,
        createdAt: 2,
    },
];

const csv = exporter.buildCsv(legs);

console.log('CSV 本体');
check('以 BOM 开头（Excel 认 UTF-8）', csv.charCodeAt(0) === 0xfeff, csv.slice(0, 1).charCodeAt(0));
check('表头是中文列名', csv.indexOf('日期,星期,类别') === 1);
check('含补贴城市', csv.indexOf('渭南') > 0);
check('含逗号的备注被引号包住', csv.indexOf('"G1234 二等座, 含""保险"""') > 0);
check('合计行在最后', /\n合计,/.test(csv));

console.log('');
console.log('原生环境写入');

// 假 Capacitor：记录 writeFile 实际收到的参数
let written = null;
let shared = null;
global.window = {
    Capacitor: {
        isNativePlatform: function () {
            return true;
        },
        registerPlugin: function (name) {
            if (name === 'Filesystem') {
                return {
                    writeFile: function (opts) {
                        written = opts;
                        return Promise.resolve({ uri: 'file:///cache/' + opts.path });
                    },
                };
            }
            if (name === 'Share') {
                return {
                    share: function (opts) {
                        shared = opts;
                        return Promise.resolve({});
                    },
                };
            }
            return null;
        },
    },
};

exportFile
    .saveText('差旅流水-明细-20261206.csv', csv)
    .then(function (res) {
        check('写入成功', res && res.ok === true, JSON.stringify(res));
        check('文件名保留 .csv', written && /\.csv$/.test(written.path), written && written.path);
        check('编码是 utf8（不再自己转 base64）', written && written.encoding === 'utf8', written && written.encoding);
        check(
            '落盘内容就是 CSV 原文',
            written && typeof written.data === 'string' && written.data.charCodeAt(0) === 0xfeff && written.data.indexOf('日期,星期') === 1,
            written && String(written.data).slice(0, 24)
        );
        check(
            '没有 base64 痕迹（不出现 77u/ 开头）',
            written && String(written.data).slice(0, 4) !== '77u/',
            written && String(written.data).slice(0, 8)
        );
        check('走了系统分享', res && res.method === 'share' && shared && /\.csv$/.test(shared.title), JSON.stringify(shared));

        console.log('');
        console.log(failed === 0 ? '全部通过 (' + passed + ')' : '失败 ' + failed + ' / ' + (passed + failed));
        process.exit(failed === 0 ? 0 : 1);
    })
    .catch(function (err) {
        console.log('  FAIL 流程异常 ' + err);
        process.exit(1);
    });
