/**
 * 报销单版式：财务科目小计 + A4 分页。
 *
 * 为什么要分科目：财务不是按「打车/高铁」审的，是按科目审——
 * 城市间交通费、住宿费、市内交通费、伙食补助费、其他。
 * 一张单子只有一行总数，财务得自己拿计算器重算一遍，那就等于没做。
 *
 * 为什么要分页：60 笔记录画一张 4000px 的长图，存相册再打印会糊、
 * 也会被 A4 截断。一页 A4 比例（1080 × 1528，即 210:297）装得下的行数是有限的。
 */

const money = require('./money');

// 画布按 A4 300dpi 取整：1080 × (297/210) ≈ 1528
const PAGE_W = 1080;
const PAGE_H = 1528;

const ROW_H = 54;
const HEAD_H = 56;
const TABLE_TOP = 300;

// 中间页能放的行数（表头之后到页脚）
const MID_ROWS = 19;
// 末页行数上限：底下还要塞合计、分项小计、附件说明、三个签字位
const LAST_ROWS = 13;

/** 财务科目。餐饮不算伙食补助（那是补贴），归到「其他」里更稳妥 */
const SUBJECTS = [
    { key: 'transport', name: '城市间交通费', cats: ['train', 'flight'] },
    { key: 'hotel', name: '住宿费', cats: ['hotel', 'housing'] },
    { key: 'city', name: '市内交通费', cats: ['taxi'] },
    { key: 'meal', name: '伙食补助费', cats: ['subsidy'] },
    { key: 'other', name: '其　他', cats: ['meal', 'other'] },
];

/** 类别 → 科目；没登记的类别兜到「其他」，宁可归错也不能漏计 */
function subjectKeyOf(category) {
    for (let i = 0; i < SUBJECTS.length; i += 1) {
        if (SUBJECTS[i].cats.indexOf(category) >= 0) {
            return SUBJECTS[i].key;
        }
    }
    return 'other';
}

/**
 * 按科目汇总。
 * 零金额的科目也返回（empty: true），财务能确认「确实没有这一项」，
 * 比直接不显示更让人放心。
 */
function subjectSummary(legs) {
    const bucket = {};
    SUBJECTS.forEach(function (subject) {
        bucket[subject.key] = { cents: 0, count: 0 };
    });
    (legs || []).forEach(function (leg) {
        const key = subjectKeyOf(leg.category);
        bucket[key].cents += Number(leg.amountCents) || 0;
        bucket[key].count += 1;
    });
    return SUBJECTS.map(function (subject) {
        const item = bucket[subject.key];
        return {
            key: subject.key,
            name: subject.name,
            cents: item.cents,
            count: item.count,
            amountText: money.format(item.cents),
            empty: item.cents === 0,
        };
    });
}

/**
 * 每页放几行。
 * 末页至少要装 LAST_ROWS 行，否则合计区会被挤掉；
 * 顺手避免出现「第 1 页 1 行、第 2 页 13 行」这种难看的切法。
 */
function pageSizes(total) {
    const n = Math.max(0, Math.floor(Number(total) || 0));
    if (n === 0) {
        return [];
    }
    if (n <= LAST_ROWS) {
        return [n];
    }
    const sizes = [];
    let rest = n;
    while (rest > LAST_ROWS) {
        let take = Math.min(MID_ROWS, rest - LAST_ROWS);
        if (take < 5) {
            take = Math.min(5, rest - 1);
        }
        sizes.push(take);
        rest -= take;
    }
    if (rest > 0) {
        sizes.push(rest);
    }
    return sizes;
}

function chunkRows(rows, sizes) {
    const out = [];
    let cursor = 0;
    (sizes || []).forEach(function (size) {
        out.push((rows || []).slice(cursor, cursor + size));
        cursor += size;
    });
    return out;
}

/** 算整张单据的页结构，report 页只负责画 */
function buildPages(rows, totalCents) {
    const sizes = pageSizes((rows || []).length);
    const chunks = chunkRows(rows, sizes);
    const total = chunks.length;
    return chunks.map(function (chunk, index) {
        return {
            rows: chunk,
            index: index,
            total: total,
            isLast: index === total - 1,
            isFirst: index === 0,
            height: PAGE_H,
            // 上一页带过来的行数，给「续上页」提示用
            offset: chunk.length && index > 0 ? sizes.slice(0, index).reduce(function (a, b) { return a + b; }, 0) : 0,
        };
    });
}

module.exports = {
    PAGE_W,
    PAGE_H,
    ROW_H,
    HEAD_H,
    TABLE_TOP,
    MID_ROWS,
    LAST_ROWS,
    SUBJECTS,
    subjectKeyOf,
    subjectSummary,
    pageSizes,
    chunkRows,
    buildPages,
};
