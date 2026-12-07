# 青台

安卓横屏 2D 台球游戏，支持中式八球、15 红球斯诺克、自由练习、同机双人和局域网对战。

## 安装和更新

从 [GitHub Releases](https://github.com/Kirin6325/qingtai-billiards/releases/latest) 下载 `Qingtai-版本号.apk`。安装后可以在游戏首页右上角的「软件更新」里检查更新，也可以开启「发现新版时自动下载」。安装升级时请确认 Android 的系统提示。

游戏和局域网房间可以离线使用。联机时两台设备连同一个 Wi‑Fi 或热点。客机也可以用浏览器打开房主分享的地址。

## 构建和发布

在 Windows 上使用 JDK 17、Android SDK Platform 35 和 Build Tools 35.0.0，运行 `.\build-apk.ps1 -Sdk <SDK目录> -Jdk <JDK目录>`。签名后的 APK 位于 `dist/`。

发布新版时，递增 `app/AndroidManifest.xml` 中的 `versionCode`，更新 `versionName`，然后沿用同一枚签名密钥打包。创建匹配的 `v版本号` 正式 Release 并上传 `Qingtai-版本号.apk`，游戏会从最新正式 Release 读取升级信息。
