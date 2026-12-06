const store = require('../../utils/store');
const picker = require('../../utils/picker');
const ledger = require('../../utils/ledger');
const expenseUtil = require('../../utils/expense');

const PAGE = {
    data: {
        lp: picker.emptyListState(),
        year: 0,
        years: [],
        yearIndex: 0,
        hasData: false,
        summary: { totalText: '0.00', count: 0, activeDays: 0, avgText: '0.00' },
        months: [],
        cities: [],
        breakdown: [],
    },

    onShow() {
        this.load();
    },

    onLoad() {
        this.load();
    },

    load() {
        const legs = store.legStore.list().data;
        const thisYear = new Date().getFullYear();
        const yearSet = {};
        legs.forEach(function (leg) {
            const year = Number((leg.date || '').slice(0, 4));
            if (year) {
                yearSet[year] = true;
            }
        });
        yearSet[thisYear] = true;
        const years = Object.keys(yearSet).map(Number).sort(function (a, b) {
            return b - a;
        });

        let year = this.data.year || thisYear;
        if (years.indexOf(year) < 0) {
            year = years[0];
        }
        const yearIndex = years.indexOf(year);

        const summary = ledger.yearSummary(legs, year);
        const prefix = String(year) + '-';
        const yearLegs = legs.filter(function (leg) {
            return (leg.date || '').indexOf(prefix) === 0;
        });
        const breakdown = expenseUtil.summarize(yearLegs).breakdown;

        this.setData({
            year: year,
            years: years,
            yearIndex: yearIndex,
            hasData: summary.count > 0,
            summary: {
                totalText: summary.totalText,
                count: summary.count,
                activeDays: summary.activeDays,
                avgText: summary.avgText,
            },
            months: summary.months,
            cities: summary.cities,
            breakdown: breakdown,
        });
    },

    openYearPicker() {
        this.setData({
            lp: {
                show: true,
                field: 'year',
                value: String(this.data.year),
                items: this.data.years.map(function (item) {
                    return String(item);
                }),
            },
        });
    },

    applyPicked(picked) {
        if (picked.field !== 'year') {
            return;
        }
        const year = Number(picked.value);
        const index = this.data.years.indexOf(year);
        this.setData({ year: year, yearIndex: index < 0 ? 0 : index });
        this.load();
    },

    handlePrev() {
        const index = this.data.yearIndex + 1;
        if (index >= this.data.years.length) {
            return;
        }
        this.setData({ year: this.data.years[index], yearIndex: index });
        this.load();
    },

    handleNext() {
        const index = this.data.yearIndex - 1;
        if (index < 0) {
            return;
        }
        this.setData({ year: this.data.years[index], yearIndex: index });
        this.load();
    },
    /* 页内选择器：字面定义，避免依赖运行时混入 */
    lpOpen(event) {
        return picker.datePickerMethods.lpOpen.call(this, event);
    },
    lpPick(event) {
        return picker.datePickerMethods.lpPick.call(this, event);
    },
    lpClose(event) {
        return picker.datePickerMethods.lpClose.call(this, event);
    },
    lpNoop(event) {
        return picker.datePickerMethods.lpNoop.call(this, event);
    },

};

Page(PAGE);
