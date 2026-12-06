'use strict';

/**
 * 极简 WXML 解析器（构建期使用）
 *
 * 只支持本项目实际用到的语法子集：
 *   - 元素 / 自闭合元素 / 文本 / 注释
 *   - 属性 name="value"、name='value'、无值属性
 *   - {{ }} 插值原样保留，交给运行时求值
 *
 * 关键点：属性值里可能出现 `{{a > b}}` 或 `{{a < b}}`，
 * 所以扫描开始标签时必须跟踪引号状态，不能在引号内的 > 处截断。
 */

const VOID_TAGS = { input: 1, br: 1, hr: 1, img: 1, image: 1 };

function parse(source) {
    const root = { type: 'root', children: [] };
    const stack = [root];
    const n = source.length;
    let i = 0;

    function top() {
        return stack[stack.length - 1];
    }

    function pushText(text) {
        if (!text) {
            return;
        }
        top().children.push({ type: 'text', text: text });
    }

    while (i < n) {
        const lt = source.indexOf('<', i);
        if (lt < 0) {
            pushText(source.slice(i));
            break;
        }
        if (lt > i) {
            pushText(source.slice(i, lt));
        }

        // 注释
        if (source.startsWith('<!--', lt)) {
            const end = source.indexOf('-->', lt);
            i = end < 0 ? n : end + 3;
            continue;
        }

        // 闭合标签
        if (source.startsWith('</', lt)) {
            const end = source.indexOf('>', lt);
            if (end < 0) {
                throw new Error('未闭合的结束标签，位置 ' + lt);
            }
            const name = source.slice(lt + 2, end).trim().toLowerCase();
            let matched = -1;
            for (let k = stack.length - 1; k >= 1; k -= 1) {
                if (stack[k].tag === name) {
                    matched = k;
                    break;
                }
            }
            if (matched < 0) {
                // 空元素写了显式闭合（如 <image></image>），无栈可弹，直接忽略
                if (VOID_TAGS[name]) {
                    i = end + 1;
                    continue;
                }
                throw new Error('多余的结束标签 </' + name + '>，位置 ' + lt);
            }
            stack.length = matched;
            i = end + 1;
            continue;
        }

        // 开始标签
        let p = lt + 1;
        let name = '';
        while (p < n && !/[\s/>]/.test(source[p])) {
            name += source[p];
            p += 1;
        }
        if (!name) {
            // 不是标签，按文本处理（例如正文里的裸 < ）
            pushText('<');
            i = lt + 1;
            continue;
        }

        const node = { type: 'element', tag: name.toLowerCase(), attrs: {}, children: [] };
        let selfClose = false;

        while (p < n) {
            while (p < n && /\s/.test(source[p])) {
                p += 1;
            }
            if (p >= n) {
                break;
            }
            if (source[p] === '/') {
                selfClose = true;
                p += 1;
                if (source[p] === '>') {
                    p += 1;
                }
                break;
            }
            if (source[p] === '>') {
                p += 1;
                break;
            }

            let attrName = '';
            while (p < n && !/[\s=/>]/.test(source[p])) {
                attrName += source[p];
                p += 1;
            }
            if (!attrName) {
                // 异常字符（例如孤立的 =），跳过一个避免死循环
                p += 1;
                continue;
            }

            while (p < n && /\s/.test(source[p])) {
                p += 1;
            }

            let attrValue = null;
            if (source[p] === '=') {
                p += 1;
                while (p < n && /\s/.test(source[p])) {
                    p += 1;
                }
                const quote = source[p];
                if (quote === '"' || quote === "'") {
                    p += 1;
                    const close = source.indexOf(quote, p);
                    if (close < 0) {
                        throw new Error('属性 ' + attrName + ' 的引号未闭合');
                    }
                    attrValue = source.slice(p, close);
                    p = close + 1;
                } else {
                    let raw = '';
                    while (p < n && !/[\s>]/.test(source[p])) {
                        raw += source[p];
                        p += 1;
                    }
                    attrValue = raw;
                }
            }
            node.attrs[attrName] = attrValue === null ? '' : attrValue;
        }

        i = p;
        top().children.push(node);

        if (!selfClose && !VOID_TAGS[node.tag]) {
            stack.push(node);
        }
    }

    if (stack.length > 1) {
        const open = stack
            .slice(1)
            .map(function (item) {
                return '<' + item.tag + '>';
            })
            .join('');
        throw new Error('标签未闭合：' + open);
    }

    return root;
}

/** 压缩成便于内联进 JS 的紧凑结构 */
function compact(node) {
    if (node.type === 'text') {
        const text = node.text.replace(/\s+/g, ' ');
        if (!text.trim()) {
            return null;
        }
        return ['t', text];
    }
    if (node.type === 'root') {
        return ['r', compactChildren(node.children)];
    }
    return ['e', node.tag, node.attrs, compactChildren(node.children)];
}

function compactChildren(children) {
    const out = [];
    for (let i = 0; i < children.length; i += 1) {
        const item = compact(children[i]);
        if (item) {
            out.push(item);
        }
    }
    return out;
}

module.exports = { parse: parse, compact: compact };
