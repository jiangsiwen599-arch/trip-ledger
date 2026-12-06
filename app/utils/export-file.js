/**
 * 把文本存成文件并交给用户
 *
 * 三个环境三条路，能成哪个走哪个：
 *   - iOS 壳：Capacitor 的 Filesystem 写进缓存目录，再用 Share 弹系统分享
 *     （存到「文件」、发微信、发邮件都行，比下载靠谱）
 *   - 小程序：写进 USER_DATA_PATH，再转发给聊天窗口
 *   - 浏览器：a[download] 直接下载
 *
 * 全部失败也要给出人话，不能静默。
 */

function native() {
    if (typeof window === 'undefined' || !window.Capacitor) {
        return false;
    }
    const cap = window.Capacitor;
    if (typeof cap.isNativePlatform === 'function') {
        return cap.isNativePlatform();
    }
    return !!cap.Plugins;
}

function plugin(name) {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    if (!cap) {
        return null;
    }
    if (typeof cap.registerPlugin === 'function') {
        const p = cap.registerPlugin(name);
        if (p) {
            return p;
        }
    }
    return (cap.Plugins && cap.Plugins[name]) || null;
}

/** UTF-8 文本 → base64，Capacitor 的 Filesystem 只收 base64 */
function toBase64(text) {
    if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
        const bytes = new TextEncoder().encode(text);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 1) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }
    // 兜底：小程序环境没有 btoa
    if (typeof wx !== 'undefined' && wx && wx.getFileSystemManager) {
        return '';
    }
    return '';
}

function saveNative(name, text) {
    const fs = plugin('Filesystem');
    const share = plugin('Share');
    if (!fs || typeof fs.writeFile !== 'function') {
        return Promise.resolve({ ok: false, reason: 'no-filesystem' });
    }
    const data = toBase64(text);
    return fs
        .writeFile({ path: name, data: data, directory: 'CACHE', encoding: 'base64' })
        .then(function (res) {
            const uri = res && res.uri;
            if (share && typeof share.share === 'function' && uri) {
                return share
                    .share({ title: name, url: uri, dialogTitle: '导出表格' })
                    .then(function () {
                        return { ok: true, method: 'share', message: '已打开系统分享，选「存储到文件」或直接发出去' };
                    })
                    .catch(function (err) {
                        // 用户点取消不算失败
                        const msg = String((err && err.message) || err);
                        if (/cancel/i.test(msg)) {
                            return { ok: false, reason: 'cancelled', message: '已取消' };
                        }
                        return { ok: true, method: 'file', message: '文件已生成：' + uri };
                    });
            }
            return { ok: true, method: 'file', message: '文件已生成：' + uri };
        })
        .catch(function (err) {
            return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
        });
}

function saveMini(name, text) {
    const wxApi = typeof wx !== 'undefined' ? wx : null;
    if (!wxApi || typeof wxApi.getFileSystemManager !== 'function') {
        return Promise.resolve({ ok: false, reason: 'no-fs' });
    }
    try {
        const fs = wxApi.getFileSystemManager();
        const path = wxApi.env.USER_DATA_PATH + '/' + name;
        fs.writeFileSync(path, text, 'utf8');
        if (typeof wxApi.shareFileMessage === 'function') {
            return new Promise(function (resolve) {
                wxApi.shareFileMessage({
                    filePath: path,
                    fileName: name,
                    success: function () {
                        resolve({ ok: true, method: 'share', message: '已转发，去聊天窗口里保存' });
                    },
                    fail: function (err) {
                        const msg = String((err && err.errMsg) || err);
                        if (/cancel/i.test(msg)) {
                            resolve({ ok: false, reason: 'cancelled', message: '已取消' });
                            return;
                        }
                        resolve({ ok: false, reason: 'share-failed', message: msg });
                    },
                });
            });
        }
        return Promise.resolve({ ok: true, method: 'file', message: '文件已生成：' + path });
    } catch (err) {
        return Promise.resolve({ ok: false, reason: 'write-failed', message: String((err && err.message) || err) });
    }
}

function saveBrowser(name, text) {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') {
        return Promise.resolve({ ok: false, reason: 'no-download' });
    }
    try {
        const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 1500);
        return Promise.resolve({ ok: true, method: 'download', message: '已开始下载：' + name });
    } catch (err) {
        return Promise.resolve({ ok: false, reason: 'download-failed', message: String((err && err.message) || err) });
    }
}

/** 统一入口 */
function saveText(name, text) {
    if (native()) {
        return saveNative(name, text);
    }
    if (typeof wx !== 'undefined' && wx && typeof wx.getFileSystemManager === 'function') {
        return saveMini(name, text);
    }
    return saveBrowser(name, text);
}

module.exports = {
    toBase64,
    saveText,
};
