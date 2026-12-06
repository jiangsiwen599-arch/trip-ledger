// 检测：普通 function 回调里误用 this（回调里的 this 不是页面实例）
// Page({...}) 的方法用简写，不含 function 关键字，所以「function 函数体里出现 this.」基本就是错的
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'app');

function walk(dir, out) {
    fs.readdirSync(dir).forEach(function (name) {
        const full = path.join(dir, name);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) {
            if (name === 'node_modules' || name === 'assets') {
                return;
            }
            walk(full, out);
        } else if (name.slice(-3) === '.js') {
            out.push(full);
        }
    });
    return out;
}

function lineOf(text, index) {
    return text.slice(0, index).split('\n').length;
}

function findBodyEnd(text, start) {
    let depth = 0;
    let i = start;
    while (i < text.length) {
        const ch = text[i];
        if (ch === '"' || ch === "'" || ch === '`') {
            const quote = ch;
            i += 1;
            while (i < text.length && text[i] !== quote) {
                if (text[i] === '\\') {
                    i += 1;
                }
                i += 1;
            }
        } else if (ch === '{') {
            depth += 1;
        } else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
                return i;
            }
        }
        i += 1;
    }
    return text.length;
}

const files = walk(ROOT, []);
let errors = 0;

files.forEach(function (file) {
    const text = fs.readFileSync(file, 'utf8');
    const re = /\bfunction\b[^\n{]*\{/g;
    let match = re.exec(text);
    while (match) {
        const bodyStart = match.index + match[0].length - 1;
        const bodyEnd = findBodyEnd(text, bodyStart);
        const body = text.slice(bodyStart, bodyEnd);
        // 函数体内出现 this. 视为误用（模块级函数不该依赖 this）
        if (/\bthis\s*\./.test(body)) {
            errors += 1;
            const relative = path.relative(ROOT, file);
            console.log('  ✗ ' + relative + ':' + lineOf(text, match.index) + ' 普通 function 里用了 this');
        }
        re.lastIndex = match.index + match[0].length;
        match = re.exec(text);
    }
});

console.log(errors === 0
    ? 'this 绑定检查：0 错误（扫描 ' + files.length + ' 个 js）'
    : 'this 绑定检查：' + errors + ' 处错误');
process.exit(errors ? 1 : 0);
