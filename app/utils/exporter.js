/**
 * 导出表格（CSV，Excel 直接双击打开）
 *
 * 为什么不写 xlsx：xlsx 是个 zip 包，得引一个几百 KB 的库，
 * 而财务要的就是「能拿去算」。CSV 带 BOM 后 Excel 打开中文不乱码，
 * 金额写成数字（两位小数）能直接求和，比带格式的表格更好用。
 *
 * 纯函数：只负责把数据拼成字符串，存盘/分享在 export-file.js 里做。
 */

const money = require('./money');
const dateUtil = require('./date');
const paging = require('./paging');
const store = require('./store');

const BOM = '\ufeff';

/** Excel 里想让它当文本，否则 001、+86 会被吃掉 */
function asText(value) {
    const text = value === null || value === undefined ? '' : String(value);
    if (!text) {
        return '';
    }
    // 等号开头会被当公式
    if (/^[=+\-@]/.test(text)) {
        return "'" + text;
    }
    return text;
}

function cell(value) {
    const text = asText(value);
    if (/[",\r\n]/.test(text)) {
        return '"' + text.replace(/"/g, '""') + '"';
    }
    return text;
}

function yuan(cents) {
    return money.format(Number(cents) || 0);
}

function categoryName(category) {
    const list = (store.CATEGORIES || []).filter(function (item) {
        return item.key === category;
    });
    return list.length ? list[0].name : category;
}

function subjectName(category) {
    const key = paging.subjectKeyOf(category);
    const list = paging.SUBJECTS.filter(function (item) {
        return item.key === key;
    });
    return list.length ? list[0].name.replace(/　/g, '') : '其他';
}

const HEADERS = [
    '日期',
    '星期',
    '类别',
    '财务科目',
    '城市',
    '出发地',
    '金额(元)',
    '天数',
    '单价(元)',
    '备注',
    '发票号',
    '票据(张)',
    '自动生成',
];

/** 一笔记录 → 一行 */
function rowOf(leg) {
    const days = Number(leg.days) || 0;
    const perDay = Number(leg.perDayCents) || 0;
    return [
        leg.date || '',
        leg.date ? dateUtil.weekday(leg.date) : '',
        categoryName(leg.category),
        subjectName(leg.category),
        leg.city || '',
        leg.fromPlace || '',
        yuan(leg.amountCents),
        days ? String(days) : '',
        perDay ? yuan(perDay) : '',
        leg.note || '',
        leg.invoiceNo || '',
        String(leg.photoCount || 0),
        leg.auto ? '是' : '',
    ];
}

/**
 * 明细表。
 * 末尾带一行合计，财务扫一眼能对上；空表也照样给表头，
 * 免得「导出成功但文件是空的」更让人怀疑。
 */
function buildCsv(legs) {
    const list = (legs || []).slice().sort(function (a, b) {
        const da = a.date || '';
        const db = b.date || '';
        if (da !== db) {
            return da < db ? -1 : 1;
        }
        return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
    });

    const lines = [];
    lines.push(HEADERS.map(cell).join(','));

    let total = 0;
    let photoTotal = 0;
    list.forEach(function (leg) {
        total += Number(leg.amountCents) || 0;
        photoTotal += Number(leg.photoCount) || 0;
        lines.push(rowOf(leg).map(cell).join(','));
    });

    lines.push(
        [
            '合计',
            '',
            '',
            '',
            '',
            '',
            yuan(total),
            '',
            '',
            list.length + ' 笔',
            '',
            String(photoTotal),
            '',
        ]
            .map(cell)
            .join(',')
    );

    // \r\n：Excel 对行尾最宽容的写法
    return BOM + lines.join('\r\n') + '\r\n';
}

/** 汇总表：按财务科目小计，交单据时一起给财务更快 */
function buildSummaryCsv(legs) {
    const subjects = paging.subjectSummary(legs || []);
    const total = subjects.reduce(function (sum, item) {
        return sum + item.cents;
    }, 0);
    const lines = [];
    lines.push(['财务科目', '笔数', '金额(元)'].map(cell).join(','));
    subjects.forEach(function (item) {
        lines.push([item.name.replace(/　/g, ''), String(item.count), yuan(item.cents)].map(cell).join(','));
    });
    lines.push(['合计', String((legs || []).length), yuan(total)].map(cell).join(','));
    return BOM + lines.join('\r\n') + '\r\n';
}

/** 文件名：差旅流水-明细-20261206.csv */
function fileName(prefix, stamp) {
    const d = stamp || dateUtil.today();
    return '差旅流水-' + prefix + '-' + String(d).replace(/-/g, '') + '.csv';
}

module.exports = {
    BOM,
    HEADERS,
    cell,
    rowOf,
    buildCsv,
    buildSummaryCsv,
    fileName,
};
