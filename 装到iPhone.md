# 装到 iPhone 上（不上架 App Store）

两条路，互不冲突，建议先走第一条今天就能用，第二条有空再弄。

---

## 路线 A：网页版加到主屏（今天就能用，0 成本）

**前提**：先用 Safari 打开

```
https://trip-ledger-web.app.workbuddy.host/?sharecode=2KBPTBZRK3
```

**步骤**

1. iPhone 上打开 **Safari**（必须是 Safari，微信内置浏览器不行）
2. 打开上面的网址
3. 点底部中间的 **分享按钮**（方框带向上箭头）
4. 往下滑，点 **添加到主屏幕**
5. 右上角「添加」

之后桌面就有个蓝色 ¥ 图标，点开是全屏的，没有地址栏，跟 App 一样。

**要注意**

- 数据存在 Safari 里，iOS 长期不用可能清理缓存 → **每周去「我的 → 导出备份」存一份**，别嫌麻烦
- 不是 App Store 里的 App，别人搜不到，只有你自己这个图标
- 换手机、清缓存后，用「导入备份」恢复

---

## 路线 B：真正的 App（免费签名，7 天续一次）

Windows 上产不出 iOS 安装包，必须用 macOS 编译。所以编译放到 GitHub 的免费 macOS 机器上，Windows 只负责最后的签名安装。

### 你已经有的

- `web/` —— 网页版代码（iOS 壳子直接复用，不用重写）
- `capacitor.config.json` —— 壳子配置，App ID 是 `com.huaka.tripledger`
- `package.json` —— 依赖声明
- `.github/workflows/ios.yml` —— 自动编译脚本

### 你要做的

**第 1 步：注册 GitHub（免费）**

去 https://github.com 注册，记下用户名。

**第 2 步：建仓库并推代码**

仓库已经在本地建好并提交了（95 个文件，含流水线配置），你不用再 `git init`。

先在 GitHub 网页上建一个空仓库，名字 `trip-ledger`，**不要勾选** 添加 README / .gitignore / license。

然后在 `D:\报销程序` 下执行（把 `你的用户名` 换掉）：

```bash
git branch -M main
git remote add origin https://github.com/你的用户名/trip-ledger.git
git push -u origin main
```

> 建议建成 **Public**（公开）仓库：私有仓库跑 macOS 编译要消耗免费额度，公开仓库不限量。代码公开对你没影响。
> 推送时如果弹出登录框，用 GitHub 的 **Personal Access Token** 当密码（Settings → Developer settings → Tokens (classic) → 生成一个带 `repo` 权限的）。


**第 3 步：等编译**

推上去之后，打开仓库页面的 **Actions** 标签，会看到「编译 iOS 安装包」在跑，大约 10–20 分钟。

跑完点进去，页面底部 **Artifacts** 里下载 `trip-ledger-ipa`，解压得到 `trip-ledger.ipa`。

> 第一次很可能报错（Capacitor 和 Xcode 版本之间偶尔有摩擦）。把红色那段日志发我，我改配置。

**第 4 步：Windows 上装驱动**

你这台机器已经装了 **Apple Mobile Device Support**（`AppleMobileDeviceService.exe` 在）和 **爱思助手**，驱动这一关已经过了。数据线连上 iPhone，手机上点「信任此电脑」即可。

**第 5 步：签名安装**

1. 下载 **Sideloadly**：https://sideloadly.io（免安装，解压即用）
2. 打开，把 `trip-ledger.ipa` 拖进去，设备选你的 iPhone
3. Apple ID 填你自己的（不用买开发者账号），点 Start
4. 输入 Apple ID 密码；如果开了双重认证，会弹一个验证码框，填手机上收到的 6 位
5. 手机上会多一个 App，第一次打开要去 **设置 → 通用 → VPN与设备管理** 里点「信任」

> 也可以用已经装好的**爱思助手**：工具箱 → IPA 签名 → 选 ipa → 填 Apple ID → 签名后直接安装。效果一样，但它偶尔会要求装个辅助组件，Sideloadly 更干净。


**第 6 步：每 7 天续一次**

免费签名的证书 7 天过期。到期后 App 打不开，图标还在，**数据不会丢**。

续期：手机连电脑 → 打开 Sideloadly → 同一个 ipa 重新 Start → 覆盖安装。

嫌麻烦可以试 **AltStore**（同一 WiFi 下自动续），但它在 iOS 上后台刷新不太可靠，得时不时手动打开一下。

---

## 两个坑，先说清楚

**1. 数据不通用**

网页版和 App 版是两个独立存储（App ID 不同），互不相通。

要搬数据：网页版「我的 → 导出备份」复制那段文本 → 装好 App 后「导入备份」粘贴进去。

**2. 「存到相册」在 App 版里会降级**

网页版在 iPhone 上存单据是走系统分享面板，你可以选「存储图像」。

App 版（WebView 里）这个接口不可用，会改为打开图片让你长按保存。打印报销单时仍然能拿到图，只是多一步。

要彻底解决得给壳子加文件系统插件，属于第二版的事。

---

## 想少折腾？还有两条

- **借一台 Mac**：装 Xcode，`npx cap add ios` → 打开工程 → 选你的手机 → Run。10 分钟装好，一样是 7 天免费签名。
- **TestFlight**：买 Apple 开发者账号（$99/年），我改一下流水线直接上传 TestFlight，手机上装个 TestFlight 点链接就装，90 天续一次，永远不用连电脑。**内部测试不需要审核，也不算上架**。

---

## 成本对照

| | 路线 A 网页版 | 路线 B 免费签名 | 路线 B+ TestFlight |
|---|---|---|---|
| 花钱 | 0 | 0 | 约 700 元/年 |
| 桌面图标 | 有 | 有 | 有 |
| 打开后 | 全屏无地址栏 | 原生全屏 | 原生全屏 |
| 数据稳定性 | Safari 可能清缓存 | 沙盒，稳 | 沙盒，稳 |
| 维护 | 无 | 每 7 天重签 | 90 天续一次 |
| 需要电脑 | 不用 | 每 7 天连一次 | 一次都不用 |
