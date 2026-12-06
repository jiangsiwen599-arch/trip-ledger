const store = require('../../utils/store');
const ledger = require('../../utils/ledger');
const expenseUtil = require('../../utils/expense');
const dateUtil = require('../../utils/date');
const money = require('../../utils/money');
const paging = require('../../utils/paging');

const W = paging.PAGE_W;
const H = paging.PAGE_H;
const ROW_H = paging.ROW_H;
const HEAD_H = paging.HEAD_H;
const TABLE_TOP = paging.TABLE_TOP;
const PAD = 60;
const LEFT = PAD;
const RIGHT = W - PAD;
// 690rpx 宽 → A4 高的显示尺寸
const CANVAS_RPX_H = Math.round((690 * H) / W);

function fitText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) {
        return text;
    }
    let cut = text;
    while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) {
        cut = cut.slice(0, -1);
    }
    return cut + '…';
}

Page({
    data: {
        reportId: '',
        viewState: 'loading',
        canvasHeightRpx: CANVAS_RPX_H,
        pageIndex: 0,
        pageTotal: 1,
        status: 'draft',
        statusText: '待提交',
        statusTone: 'wait',
        totalText: '0.00',
        upperText: '零元整',
        countText: '0 笔',
        rangeText: '',
        exporting: false,
        imagePaths: [],
        confirmShow: false,
        authShow: false,
    },

    onLoad(options) {
        if (!options || !options.id) {
            this.setData({ viewState: 'error' });
            return;
        }
        this.setData({ reportId: options.id });
        this.load();
    },

    onUnload() {
        this.canvasNode = null;
    },

    load() {
        const reportResult = store.reportStore.getById(this.data.reportId);
        if (reportResult.error || !reportResult.data) {
            this.setData({ viewState: 'error' });
            return;
        }
        const report = reportResult.data;
        const allLegs = store.legStore.list().data;
        const ids = report.legIds || [];
        const legs = ledger.sortAsc(allLegs.filter(function (leg) {
            return ids.indexOf(leg.id) >= 0;
        }));
        const sum = expenseUtil.summarize(legs);
        const settings = store.getSettings();
        const status = store.statusOf(report.status);

        const rows = legs.map(function (leg) {
            const view = expenseUtil.decorate(leg);
            const desc = view.subtitle ? view.title + '　' + view.subtitle : view.title;
            return {
                // 住宿跨天不在这里堆日期（列窄会压到类别列），退房日已写在描述里
                date: view.dayText,
                category: view.categoryName,
                desc: desc,
                amount: view.amountText,
                tone: view.tone,
            };
        });

        const pages = paging.buildPages(rows, sum.totalCents);

        this.doc = {
            pages: pages,
            subjects: paging.subjectSummary(legs),
            ownerText: settings.ownerName || '　',
            deptText: settings.department || '　',
            rangeText: (report.from || '') + '  至  ' + (report.to || ''),
            daysText: dateUtil.dayCount(report.from, report.to) + ' 天',
            totalText: sum.totalText,
            upperText: sum.upperText,
            countText: sum.count + ' 笔',
            photoText: sum.photoCount + ' 张',
            noText: 'NO. ' + String(report.createdAt || Date.now()).slice(-8),
        };

        this.setData({
            viewState: 'ready',
            pageIndex: 0,
            pageTotal: pages.length || 1,
            status: report.status,
            statusText: status.text,
            statusTone: status.tone,
            totalText: sum.totalText,
            upperText: sum.upperText,
            countText: sum.count + ' 笔',
            rangeText: dateUtil.dayLabel(report.from) + ' — ' + dateUtil.dayLabel(report.to),
        }, () => {
            const self = this;
            setTimeout(function () {
                self.render();
            }, 120);
        });
    },

    render() {
        const self = this;
        wx.createSelectorQuery().select('#reportCanvas').fields({ node: true, size: true }).exec(function (res) {
            if (!res || !res[0] || !res[0].node) {
                return;
            }
            const canvas = res[0].node;
            // 页高固定为 A4 比例，翻页只重绘不重设尺寸，导出才稳定
            canvas.width = W;
            canvas.height = H;
            self.canvasNode = canvas;
            self.paintCurrent();
        });
    },

    paintCurrent() {
        if (!this.canvasNode || !this.doc) {
            return;
        }
        const ctx = this.canvasNode.getContext('2d');
        const page = this.doc.pages[this.data.pageIndex] || this.doc.pages[0];
        if (!page) {
            return;
        }
        this.paint(ctx, this.doc, page);
    },

    /** 画一页。页高固定，续页重复报销人与标题，散页了也认得出是谁的 */
    paint(ctx, doc, page) {
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);

        // ---- 单号 ----
        ctx.fillStyle = '#8e8e93';
        ctx.font = '20px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(doc.noText, RIGHT, 56);

        // ---- 标题 ----
        ctx.fillStyle = '#1c1c1e';
        ctx.font = 'bold 44px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('差 旅 费 报 销 单', W / 2, 100);
        ctx.fillRect(LEFT, 122, RIGHT - LEFT, 3);
        ctx.fillRect(LEFT, 130, RIGHT - LEFT, 1);

        // ---- 信息区 ----
        ctx.textAlign = 'left';
        ctx.font = '24px sans-serif';
        const labelW = 110;
        const colA = LEFT;
        const colB = 560;

        function pair(x, y, label, value) {
            ctx.fillStyle = '#8e8e93';
            ctx.fillText(label, x, y);
            ctx.fillStyle = '#1c1c1e';
            ctx.fillText(fitText(ctx, value, RIGHT - (x + labelW - 24)), x + labelW - 24, y);
        }

        pair(colA, 186, '报销人', doc.ownerText);
        pair(colB, 186, '部门', doc.deptText);
        if (page.isFirst) {
            pair(colA, 232, '出差日期', doc.rangeText);
            pair(colB, 232, '天数', doc.daysText);
        } else {
            ctx.fillStyle = '#8e8e93';
            ctx.fillText('（续上页）', colA, 232);
            pair(colB, 232, '出差日期', doc.rangeText);
        }

        ctx.fillStyle = '#e5e5ea';
        ctx.fillRect(LEFT, 258, RIGHT - LEFT, 2);

        // ---- 表头 ----
        const colDate = LEFT + 6;
        const colCat = LEFT + 140;
        const colDesc = LEFT + 280;
        const colAmtRight = RIGHT - 10;

        ctx.fillStyle = '#f2f2f7';
        ctx.fillRect(LEFT, TABLE_TOP, RIGHT - LEFT, HEAD_H);

        ctx.fillStyle = '#6e6e73';
        ctx.font = 'bold 24px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('日期', colDate, TABLE_TOP + 37);
        ctx.fillText('类别', colCat, TABLE_TOP + 37);
        ctx.fillText('行程 / 事项', colDesc, TABLE_TOP + 37);
        ctx.textAlign = 'right';
        ctx.fillText('金额 (元)', colAmtRight, TABLE_TOP + 37);

        ctx.fillStyle = '#e5e5ea';
        ctx.fillRect(LEFT, TABLE_TOP + HEAD_H, RIGHT - LEFT, 2);

        // ---- 明细 ----
        let y = TABLE_TOP + HEAD_H;
        ctx.textAlign = 'left';
        page.rows.forEach(function (row, index) {
            const top = y + index * ROW_H;
            if (index % 2 === 1) {
                ctx.fillStyle = '#fafafa';
                ctx.fillRect(LEFT, top, RIGHT - LEFT, ROW_H);
            }
            const base = top + 36;
            ctx.fillStyle = '#3a3a3c';
            ctx.font = '23px sans-serif';
            ctx.fillText(row.date, colDate, base);
            ctx.fillText(row.category, colCat, base);
            ctx.fillStyle = '#1c1c1e';
            const desc = fitText(ctx, row.desc, colAmtRight - colDesc - 150);
            ctx.fillText(desc, colDesc, base);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#1c1c1e';
            ctx.fillText(row.amount, colAmtRight, base);
            ctx.textAlign = 'left';

            ctx.fillStyle = '#f2f2f7';
            ctx.fillRect(LEFT, top + ROW_H - 1, RIGHT - LEFT, 1);
        });

        y = y + page.rows.length * ROW_H;

        // ---- 竖线 ----
        ctx.fillStyle = '#e5e5ea';
        ctx.fillRect(LEFT + 130, TABLE_TOP, 1, y - TABLE_TOP);
        ctx.fillRect(LEFT + 270, TABLE_TOP, 1, y - TABLE_TOP);
        ctx.fillRect(RIGHT - 140, TABLE_TOP, 1, y - TABLE_TOP);

        if (page.isLast) {
            this.paintTotals(ctx, doc, y, colAmtRight);
        } else {
            ctx.fillStyle = '#c7c7cc';
            ctx.font = '22px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText('（接下页）', LEFT + 4, y + 34);
        }

        // ---- 页码 ----
        ctx.fillStyle = '#c7c7cc';
        ctx.font = '19px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('第 ' + (page.index + 1) + ' 页 / 共 ' + page.total + ' 页', W / 2, H - 34);
    },

    /** 合计 + 分项小计 + 附件 + 签字，只画在末页 */
    paintTotals(ctx, doc, y, colAmtRight) {
        const sumTop = y + 22;
        ctx.fillStyle = '#f2f2f7';
        ctx.fillRect(LEFT, sumTop, RIGHT - LEFT, 62);

        ctx.fillStyle = '#6e6e73';
        ctx.font = '26px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('合计（大写）', LEFT + 16, sumTop + 41);

        ctx.fillStyle = '#1c1c1e';
        ctx.font = '24px sans-serif';
        ctx.fillText(fitText(ctx, doc.upperText, 400), LEFT + 210, sumTop + 41);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 34px sans-serif';
        ctx.fillText('¥' + doc.totalText, colAmtRight, sumTop + 43);

        // 分项小计：财务按科目审，零金额也列出来
        ctx.textAlign = 'left';
        ctx.fillStyle = '#8e8e93';
        ctx.font = '22px sans-serif';
        ctx.fillText('分项小计', LEFT + 4, sumTop + 90);

        let sy = sumTop + 98;
        doc.subjects.forEach(function (item) {
            ctx.textAlign = 'left';
            ctx.fillStyle = item.empty ? '#c7c7cc' : '#6e6e73';
            ctx.font = '24px sans-serif';
            ctx.fillText(item.name, LEFT + 4, sy + 24);

            ctx.textAlign = 'right';
            ctx.fillStyle = item.empty ? '#c7c7cc' : '#1c1c1e';
            ctx.fillText(item.empty ? '—' : item.amountText, colAmtRight, sy + 24);
            sy += 34;
        });

        // 附件说明
        const noteY = sy + 22;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#8e8e93';
        ctx.font = '22px sans-serif';
        ctx.fillText('共 ' + doc.countText + ' · 附发票 ' + doc.photoText, LEFT + 4, noteY);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#c7c7cc';
        ctx.font = '19px sans-serif';
        ctx.fillText('本单由「差旅流水单」生成 · 明细与附件均留档', RIGHT, noteY);

        // 签字区
        const signTop = noteY + 26;
        ctx.fillStyle = '#e5e5ea';
        ctx.fillRect(LEFT, signTop, RIGHT - LEFT, 2);

        const signY = signTop + 62;
        const third = (RIGHT - LEFT) / 3;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#6e6e73';
        ctx.font = '23px sans-serif';
        ctx.fillText('报销人签字：', LEFT + 4, signY);
        ctx.fillText('部门审核：', LEFT + third + 10, signY);
        ctx.fillText('财务审批：', LEFT + third * 2 + 10, signY);

        ctx.fillStyle = '#d1d1d6';
        ctx.fillRect(LEFT + 130, signY + 8, third - 150, 2);
        ctx.fillRect(LEFT + third + 120, signY + 8, third - 150, 2);
        ctx.fillRect(LEFT + third * 2 + 120, signY + 8, third - 150, 2);
    },

    handlePrevPage() {
        const index = this.data.pageIndex;
        if (index <= 0) {
            return;
        }
        // setData 之后 this.data 已经同步更新，画布直接重绘，不用等视图
        this.setData({ pageIndex: index - 1 });
        this.paintCurrent();
    },

    handleNextPage() {
        const index = this.data.pageIndex;
        if (index >= this.data.pageTotal - 1) {
            return;
        }
        this.setData({ pageIndex: index + 1 });
        this.paintCurrent();
    },

    /** 逐页画 + 逐页导出：一页就是一张 A4，存相册后直接打印 */
    exportImages(thenSave) {
        const self = this;
        if (!this.canvasNode || !this.doc) {
            wx.showToast({ title: '单据还没画好', icon: 'none' });
            return;
        }
        const pages = this.doc.pages;
        this.setData({ exporting: true });
        const paths = [];
        let cursor = 0;

        function next() {
            if (cursor >= pages.length) {
                self.setData({ exporting: false, imagePaths: paths });
                self.paintCurrent();
                if (thenSave) {
                    self.saveAll(paths);
                } else {
                    wx.previewImage({ urls: paths });
                }
                return;
            }
            const ctx = self.canvasNode.getContext('2d');
            self.paint(ctx, self.doc, pages[cursor]);
            setTimeout(function () {
                wx.canvasToTempFilePath({
                    canvas: self.canvasNode,
                    x: 0,
                    y: 0,
                    width: W,
                    height: H,
                    destWidth: W,
                    destHeight: H,
                    fileType: 'jpg',
                    quality: 0.92,
                    success(res) {
                        paths.push(res.tempFilePath);
                        cursor += 1;
                        next();
                    },
                    fail() {
                        self.setData({ exporting: false, imagePaths: paths });
                        self.paintCurrent();
                        wx.showToast({ title: '导出中断', icon: 'none' });
                    },
                });
            }, 60);
        }

        next();
    },

    saveAll(paths) {
        const self = this;
        if (!paths || !paths.length) {
            return;
        }
        let cursor = 0;
        let saved = 0;

        function step() {
            if (cursor >= paths.length) {
                wx.showToast({ title: '已存 ' + saved + ' 张', icon: 'success' });
                return;
            }
            wx.saveImageToPhotosAlbum({
                filePath: paths[cursor],
                success() {
                    saved += 1;
                    cursor += 1;
                    step();
                },
                fail(err) {
                    if (String(err.errMsg).indexOf('auth') >= 0) {
                        self.setData({ authShow: true });
                        return;
                    }
                    wx.showToast({ title: '保存失败', icon: 'none' });
                },
            });
        }

        step();
    },

    exportImage() {
        this.exportImages(false);
    },

    saveToAlbum() {
        this.exportImages(true);
    },

    handleOpenSetting() {
        this.setData({ authShow: false });
        wx.openSetting();
    },

    cancelAuth() {
        this.setData({ authShow: false });
    },

    handleCopyText() {
        const doc = this.doc;
        if (!doc) {
            return;
        }
        const lines = [
            '差旅费报销单',
            '报销人：' + doc.ownerText + '　部门：' + doc.deptText,
            '出差日期：' + doc.rangeText + '（' + doc.daysText + '）',
            '------------------------------',
        ];
        doc.pages.forEach(function (page) {
            page.rows.forEach(function (row) {
                lines.push(row.date + ' ' + row.category + ' ' + row.desc + '   ¥' + row.amount);
            });
        });
        lines.push('------------------------------');
        lines.push('分项小计：');
        doc.subjects.forEach(function (item) {
            if (!item.empty) {
                lines.push('  ' + item.name + '　¥' + item.amountText + '（' + item.count + ' 笔）');
            }
        });
        lines.push('合计：¥' + doc.totalText + '（' + doc.upperText + '）');
        lines.push('共 ' + doc.countText + '，附发票 ' + doc.photoText);
        wx.setClipboardData({
            data: lines.join('\n'),
            success() {
                wx.showToast({ title: '明细已复制', icon: 'success' });
            },
        });
    },

    handleAdvanceStatus() {
        const current = this.data.status;
        let next = 'submitted';
        if (current === 'submitted') {
            next = 'settled';
        } else if (current === 'settled') {
            next = 'settled';
        }
        const labels = { submitted: '已提交', settled: '已到账' };
        if (current === 'settled') {
            wx.showToast({ title: '这张单已经到账了', icon: 'none' });
            return;
        }
        const result = store.reportStore.update(this.data.reportId, { status: next });
        if (result.error) {
            wx.showToast({ title: '更新失败', icon: 'none' });
            return;
        }
        const status = store.statusOf(next);
        this.setData({
            status: next,
            statusText: status.text,
            statusTone: status.tone,
        });
        wx.showToast({ title: '已标记' + labels[next], icon: 'success' });
    },

    handleRemove() {
        this.setData({ confirmShow: true });
    },

    cancelRemove() {
        this.setData({ confirmShow: false });
    },

    doRemove() {
        this.setData({ confirmShow: false });
        const result = store.reportStore.remove(this.data.reportId);
        if (result.error) {
            this.setData({ viewState: 'error' });
            return;
        }
        wx.showToast({ title: '已撤销', icon: 'success', duration: 800 });
        setTimeout(function () {
            wx.navigateBack();
        }, 400);
    },

    onShareAppMessage() {
        return {
            title: '差旅费报销单 ¥' + this.data.totalText,
            path: '/pages/index/index',
        };
    },
});
