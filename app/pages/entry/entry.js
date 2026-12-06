const store = require('../../utils/store');
const picker = require('../../utils/picker');
const money = require('../../utils/money');
const dateUtil = require('../../utils/date');
const ledger = require('../../utils/ledger');
const geo = require('../../utils/geo');

const CATEGORIES = store.CATEGORIES;
const ROUTE_KEYS = ['taxi', 'train', 'flight'];

function idOf() {
    return store.genId('l_');
}

const PAGE = {
    data: {
        dp: picker.emptyState(),
        isEdit: false,
        id: '',
        categories: CATEGORIES,
        category: 'taxi',
        isRoute: true,
        isHotel: false,
        isSubsidy: false,
        isSimple: false,

        date: '',
        dateDisplay: '',
        weekdayText: '',

        fromPlace: '',
        toPlace: '',
        vehicleNo: '',
        fromPlaceholder: '如 郑州东站',
        toPlacePlaceholder: '如 渭南中心医院',

        city: '',
        cityPlaceholder: '如 渭南',

        hotelName: '',
        nights: '1',
        unitPrice: '',
        endDate: '',
        endDateDisplay: '',
        endWeekdayText: '',
        spanHint: '',

        days: '1',
        perDay: '',

        amount: '',
        autoHint: '',
        note: '',
        notePlaceholder: '备注（可选）',
        invoiceNo: '',
        photos: [],
        billId: '',

        currentPlace: '',
        saving: false,
        confirmShow: false,
        errorText: '',
    },

    onLoad(options) {
        const settings = store.getSettings();
        const legs = store.legStore.list().data;
        const place = ledger.currentPlace(legs);
        const currentPlace = place ? place.place : '';

        const today = dateUtil.today();
        const patch = {
            perDay: money.centsToInput(settings.subsidyPerDayCents),
            date: today,
            dateDisplay: today,
            weekdayText: dateUtil.weekday(today),
            city: currentPlace,
            currentPlace: currentPlace,
        };

        const streak = ledger.tripStreak(legs);
        if (streak.active && streak.days > 0) {
            patch.days = String(streak.days);
        }

        // 没有可推断的地点时，让手机自己定位。
        // 异步回来，用户已经动手填了就不覆盖。
        if (!currentPlace) {
            const self0 = this;
            geo.locate().then(function (res) {
                if (!res.ok || !res.city) {
                    return;
                }
                const typed = (self0.data.city || '').trim();
                if (typed && typed !== self0.data.currentPlace) {
                    return;
                }
                self0.setData({
                    city: res.city,
                    currentPlace: res.city,
                    cityPlaceholder: res.city,
                });
            });
        }

        // 从周期费用页点「记一笔」过来：名称、金额、账单 id 一起带过来
        const params = options || {};
        if (params.note) {
            patch.note = decodeURIComponent(params.note);
        }
        if (params.amount) {
            patch.amount = decodeURIComponent(params.amount);
        }
        if (params.bill) {
            patch.billId = params.bill;
        }

        this.setData(patch);

        if (params.id) {
            this.fillFromExisting(params.id);
            return;
        }

        const initialCategory = params.category ? params.category : 'taxi';
        this.applyCategory(initialCategory, true);
        this.recalc();
    },

    fillFromExisting(id) {
        const result = store.legStore.getById(id);
        if (result.error || !result.data) {
            wx.showToast({ title: '记录不存在', icon: 'none' });
            setTimeout(function () {
                wx.navigateBack();
            }, 800);
            return;
        }
        const leg = result.data;
        const settings = store.getSettings();
        const photos = store.getPhotos(leg.id).map(function (src, index) {
            return { id: 'p' + index, src: src };
        });

        this.setData({
            isEdit: true,
            id: leg.id,
            date: leg.date || dateUtil.today(),
            dateDisplay: leg.date || dateUtil.today(),
            weekdayText: dateUtil.weekday(leg.date),
            fromPlace: leg.fromPlace || '',
            toPlace: leg.toPlace || '',
            vehicleNo: leg.vehicleNo || '',
            city: leg.city || '',
            hotelName: leg.hotelName || '',
            nights: leg.nights ? String(leg.nights) : '1',
            unitPrice: leg.unitPriceCents ? money.centsToInput(leg.unitPriceCents) : '',
            days: leg.days ? String(leg.days) : '1',
            perDay: leg.perDayCents
                ? money.centsToInput(leg.perDayCents)
                : money.centsToInput(settings.subsidyPerDayCents),
            amount: money.centsToInput(leg.amountCents),
            note: leg.note || '',
            invoiceNo: leg.invoiceNo || '',
            photos: photos,
        });
        this.applyCategory(leg.category, true);
        this.recalc();
    },

    applyCategory(key, silent) {
        const isRoute = ROUTE_KEYS.indexOf(key) >= 0;
        const isHotel = key === 'hotel';
        const isSubsidy = key === 'subsidy';
        const isSimple = key === 'meal' || key === 'other' || key === 'housing';
        let fromPlaceholder = '如 郑州东站';
        let toPlacePlaceholder = '如 渭南中心医院';
        if (key === 'taxi') {
            fromPlaceholder = this.data.currentPlace ? '默认 ' + this.data.currentPlace : '如 渭南站';
            toPlacePlaceholder = '如 中心医院';
        } else if (key === 'train') {
            fromPlaceholder = this.data.currentPlace ? '默认 ' + this.data.currentPlace : '如 郑州东';
            toPlacePlaceholder = '如 渭南';
        } else if (key === 'flight') {
            fromPlaceholder = '如 郑州';
            toPlacePlaceholder = '如 西安';
        }
        let notePlaceholder = '备注（可选）';
        if (key === 'meal') {
            notePlaceholder = '吃了什么（如：晚饭 面）';
        } else if (key === 'other') {
            notePlaceholder = '这笔是什么（如：快递费 寄报告）';
        } else if (key === 'housing') {
            notePlaceholder = '交的是什么（如：12 月电费、一季度物业费）';
        }

        const patch = {
            category: key,
            isRoute: isRoute,
            isHotel: isHotel,
            isSubsidy: isSubsidy,
            isSimple: isSimple,
            fromPlaceholder: fromPlaceholder,
            toPlacePlaceholder: toPlacePlaceholder,
            notePlaceholder: notePlaceholder,
        };

        if (!this.data.isEdit && isRoute && !this.data.fromPlace && this.data.currentPlace) {
            patch.fromPlace = this.data.currentPlace;
        }
        this.setData(patch);
        if (!silent) {
            this.recalc();
        }
    },

    handleCategory(event) {
        const key = event.currentTarget.dataset.key;
        if (key === this.data.category) {
            return;
        }
        this.applyCategory(key);
    },

    recalc() {
        const category = this.data.category;
        if (category === 'hotel') {
            const nights = Math.max(0, Number(this.data.nights) || 0);
            const unit = money.inputToCents(this.data.unitPrice);
            const cents = nights * unit;
            // 一张票管一段：入住日 + 晚数 = 离店日
            const endDate = nights > 0 ? dateUtil.addDays(this.data.date, nights) : '';
            this.setData({
                amount: cents > 0 ? money.centsToInput(cents) : '',
                endDate: endDate,
                endDateDisplay: endDate,
                endWeekdayText: endDate ? dateUtil.weekday(endDate) : '',
                spanHint: nights > 0 && endDate
                    ? dateUtil.dayLabel(this.data.date) + ' 入住 · ' + dateUtil.dayLabel(endDate) + ' ' + dateUtil.weekday(endDate) + ' 离店，共 ' + nights + ' 晚'
                    : '填晚数，离店日自动算出来',
                autoHint: nights > 0 && unit > 0
                    ? nights + ' 晚 × ¥' + money.format(unit) + ' = ¥' + money.format(cents)
                    : '填晚数和每晚价格，自动算总额',
            });
            return;
        }
        if (category === 'subsidy') {
            const days = Math.max(0, Number(this.data.days) || 0);
            const perDay = money.inputToCents(this.data.perDay);
            const cents = days * perDay;
            this.setData({
                amount: cents > 0 ? money.centsToInput(cents) : '',
                autoHint: days > 0 && perDay > 0
                    ? days + ' 天 × ¥' + money.format(perDay) + ' = ¥' + money.format(cents)
                    : '填天数，按标准自动算',
            });
            return;
        }
        this.setData({ autoHint: '' });
    },

    handleInput(event) {
        const field = event.currentTarget.dataset.field;
        const patch = {};
        patch[field] = event.detail.value;
        this.setData(patch);
        if (field === 'nights' || field === 'unitPrice' || field === 'days' || field === 'perDay') {
            this.recalc();
        }
    },

    applyPicked(picked) {
        if (picked.field !== 'date') {
            return;
        }
        const value = picked.value;
        const self = this;
        this.setData({
            date: value,
            dateDisplay: value,
            weekdayText: dateUtil.weekday(value),
        }, function () {
            if (self.data.category === 'hotel') {
                self.recalc();
            }
        });
    },

    handleAddPhoto() {
        const remain = 4 - this.data.photos.length;
        if (remain <= 0) {
            wx.showToast({ title: '最多 4 张', icon: 'none' });
            return;
        }
        const self = this;
        wx.chooseMedia({
            count: remain,
            mediaType: ['image'],
            sizeType: ['compressed'],
            sourceType: ['camera', 'album'],
            success(res) {
                const tasks = res.tempFiles.map(function (file) {
                    return self.readAsDataUrl(file.tempFilePath);
                });
                Promise.all(tasks).then(function (list) {
                    const photos = self.data.photos.concat(list.filter(Boolean).map(function (src, index) {
                        return { id: 'p' + Date.now() + index, src: src };
                    }));
                    self.setData({ photos: photos });
                }).catch(function () {
                    wx.showToast({ title: '图片读取失败', icon: 'none' });
                });
            },
        });
    },

    readAsDataUrl(filePath) {
        function compress() {
            return new Promise(function (resolve) {
                wx.compressImage({
                    src: filePath,
                    quality: 25,
                    compressedWidth: 720,
                    success(res) {
                        resolve(res.tempFilePath);
                    },
                    fail() {
                        resolve(filePath);
                    },
                });
            });
        }
        return compress().then(function (path) {
            return new Promise(function (resolve) {
                wx.getFileSystemManager().readFile({
                    filePath: path,
                    encoding: 'base64',
                    success(res) {
                        resolve('data:image/jpeg;base64,' + res.data);
                    },
                    fail() {
                        resolve('');
                    },
                });
            });
        });
    },

    handlePhotoTap(event) {
        const index = Number(event.currentTarget.dataset.index);
        const urls = this.data.photos.map(function (item) {
            return item.src;
        });
        if (!urls[index]) {
            return;
        }
        wx.previewImage({ urls: urls, current: urls[index] });
    },

    handlePhotoRemove(event) {
        const index = Number(event.currentTarget.dataset.index);
        const photos = this.data.photos.slice();
        photos.splice(index, 1);
        this.setData({ photos: photos });
    },

    buildPayload() {
        const category = this.data.category;
        const amountCents = money.inputToCents(this.data.amount);
        if (amountCents <= 0) {
            return { error: '先把金额填上' };
        }
        if (ROUTE_KEYS.indexOf(category) >= 0 && !this.data.toPlace.trim()) {
            return { error: '填一下终点，位置才能接着往下走' };
        }

        const now = Date.now();
        const payload = {
            id: this.data.isEdit ? this.data.id : idOf(),
            date: this.data.date,
            category: category,
            amountCents: amountCents,
            note: this.data.note.trim(),
            invoiceNo: this.data.invoiceNo.trim(),
            photoCount: this.data.photos.length,
            updatedAt: now,
        };

        if (ROUTE_KEYS.indexOf(category) >= 0) {
            payload.fromPlace = this.data.fromPlace.trim();
            payload.toPlace = this.data.toPlace.trim();
            if (category === 'train' || category === 'flight') {
                payload.vehicleNo = this.data.vehicleNo.trim();
                payload.city = this.data.toPlace.trim();
            }
        } else {
            payload.city = this.data.city.trim() || this.data.currentPlace;
        }

        if (category === 'hotel') {
            payload.hotelName = this.data.hotelName.trim();
            payload.nights = Number(this.data.nights) || 1;
            payload.unitPriceCents = money.inputToCents(this.data.unitPrice);
            // 存下离店日，一张票对应一段日期
            payload.endDate = dateUtil.addDays(this.data.date, payload.nights);
        }
        if (category === 'subsidy') {
            payload.days = Number(this.data.days) || 1;
            payload.perDayCents = money.inputToCents(this.data.perDay);
        }

        if (!this.data.isEdit) {
            payload.createdAt = now;
        }
        return { data: payload, error: null };
    },

    handleSave() {
        if (this.data.saving) {
            return;
        }
        const built = this.buildPayload();
        if (built.error) {
            wx.showToast({ title: built.error, icon: 'none' });
            return;
        }
        this.setData({ saving: true });
        const result = this.data.isEdit
            ? store.legStore.update(this.data.id, built.data)
            : store.legStore.create(built.data);

        if (result.error) {
            this.setData({ saving: false });
            wx.showToast({ title: '保存失败，请重试', icon: 'none' });
            return;
        }
        store.savePhotos(built.data.id, this.data.photos.map(function (item) {
            return item.src;
        }));
        // 从周期费用页过来的，记完把「已交日期」回写到账单，下次到期日自动往后推
        if (this.data.billId) {
            store.billStore.update(this.data.billId, { lastPaidDate: built.data.date });
        }
        wx.showToast({ title: '已记上', icon: 'success', duration: 900 });
        setTimeout(function () {
            wx.navigateBack();
        }, 500);
    },

    handleDelete() {
        this.setData({ confirmShow: true });
    },

    cancelDelete() {
        this.setData({ confirmShow: false });
    },

    doDelete() {
        this.setData({ confirmShow: false });
        const self = this;
        const leg = store.legStore.getById(self.data.id).data;
        const result = store.legStore.remove(self.data.id);
        if (result.error) {
            self.setData({ errorText: '删除失败，请重试' });
            return;
        }
        store.savePhotos(self.data.id, []);
        // 自动补的补贴被手动删掉，就把这天记成「别再补」，否则一刷新又长回来
        if (leg && leg.auto && leg.category === 'subsidy' && leg.date) {
            const settings = store.getSettings();
            const skip = (settings.autoSubsidy.skipDates || []).slice();
            if (skip.indexOf(leg.date) < 0) {
                skip.push(leg.date);
            }
            store.saveSettings({ autoSubsidy: { skipDates: skip } });
        }
        wx.showToast({ title: '已删除', icon: 'success', duration: 800 });
        setTimeout(function () {
            wx.navigateBack();
        }, 400);
    },
    /* 页内选择器：字面定义，避免依赖运行时混入 */
    dpOpen(event) {
        return picker.datePickerMethods.dpOpen.call(this, event);
    },
    dpShift(event) {
        return picker.datePickerMethods.dpShift.call(this, event);
    },
    dpPick(event) {
        return picker.datePickerMethods.dpPick.call(this, event);
    },
    dpPickToday(event) {
        return picker.datePickerMethods.dpPickToday.call(this, event);
    },
    dpClose(event) {
        return picker.datePickerMethods.dpClose.call(this, event);
    },
    dpNoop(event) {
        return picker.datePickerMethods.dpNoop.call(this, event);
    },

};

Page(PAGE);
