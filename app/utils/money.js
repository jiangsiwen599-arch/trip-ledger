const DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const SMALL_UNITS = ['', '拾', '佰', '仟'];
const BIG_UNITS = ['', '万', '亿', '万亿'];

function sectionToChinese(section) {
    let str = '';
    let pendingZero = false;
    const len = section.length;
    for (let i = 0; i < len; i += 1) {
        const digit = Number(section.charAt(i));
        const unit = SMALL_UNITS[len - 1 - i];
        if (digit === 0) {
            pendingZero = true;
        } else {
            if (pendingZero && str !== '') {
                str += '零';
            }
            str += DIGITS[digit] + unit;
            pendingZero = false;
        }
    }
    return str;
}

function integerToChinese(value) {
    if (value === 0) {
        return '零';
    }
    const text = String(value);
    const sections = [];
    for (let end = text.length; end > 0; end -= 4) {
        const start = Math.max(0, end - 4);
        sections.unshift(text.slice(start, end));
    }
    let result = '';
    for (let i = 0; i < sections.length; i += 1) {
        const bigIndex = sections.length - 1 - i;
        const part = sectionToChinese(sections[i]);
        if (part === '') {
            if (result !== '' ) {
                result += '零';
            }
        } else {
            if (result !== '' && part.length < 4 && result.charAt(result.length - 1) !== '零') {
                result += '零';
            }
            result += part + BIG_UNITS[bigIndex];
        }
    }
    return result.replace(/零+$/, '') || '零';
}

/**
 * 金额（分）转人民币大写
 * @param {number} cents 以分为单位的整数
 */
function toChinese(cents) {
    const value = Math.round(Number(cents) || 0);
    if (value === 0) {
        return '零元整';
    }
    const negative = value < 0;
    const abs = Math.abs(value);
    const yuan = Math.floor(abs / 100);
    const jiao = Math.floor((abs % 100) / 10);
    const fen = abs % 10;

    let text = '';
    if (yuan > 0) {
        text += integerToChinese(yuan) + '元';
    }
    if (jiao === 0 && fen === 0) {
        text += '整';
        return (negative ? '负' : '') + text;
    }
    if (jiao > 0) {
        text += DIGITS[jiao] + '角';
    } else if (yuan > 0) {
        text += '零';
    }
    if (fen > 0) {
        text += DIGITS[fen] + '分';
    }
    return (negative ? '负' : '') + text;
}

/** 分 -> 数字字符串，用于输入框 */
function centsToInput(cents) {
    const value = Math.round(Number(cents) || 0);
    if (value % 100 === 0) {
        return String(value / 100);
    }
    return (value / 100).toFixed(2);
}

/** 用户输入的元 -> 分 */
function inputToCents(input) {
    const text = String(input === null || input === undefined ? '' : input).trim();
    if (text === '') {
        return 0;
    }
    const parsed = Number(text.replace(/[^\d.\-]/g, ''));
    if (isNaN(parsed)) {
        return 0;
    }
    return Math.round(parsed * 100);
}

/** 分 -> 显示文本，浮点安全 */
function format(cents) {
    const value = Math.round(Number(cents) || 0);
    const negative = value < 0;
    const abs = Math.abs(value);
    const yuan = Math.floor(abs / 100);
    const rest = abs % 100;
    let yuanText = String(yuan);
    yuanText = yuanText.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const decimals = rest === 0 ? '00' : (rest < 10 ? '0' + rest : String(rest));
    return (negative ? '-' : '') + yuanText + '.' + decimals;
}

module.exports = {
    toChinese,
    format,
    centsToInput,
    inputToCents,
};
