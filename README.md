# 青台

安卓横屏 2D 台球游戏，支持中式八球、15 红球斯诺克、自由练习、同机双人和局域网对战。

## 安装和更新

从 [Gitee 发行版](https://gitee.com/gsn6325/qingtai-billiards/releases/latest) 或 [GitHub Releases](https://github.com/Kirin6325/qingtai-billiards/releases/latest) 下载 `Qingtai-版本号.apk`。安装后可以在游戏首页右上角检查更新，或开启「发现新版时自动下载」。游戏优先从 Gitee 检查和下载，失败时会尝试 GitHub。自动发现新版时会在首页显示中文更新日志，点「更新」后按 Android 的系统提示完成安装。 [更新日志](CHANGELOG.md)

游戏和局域网房间可以离线使用。联机时两台设备连同一个 Wi‑Fi 或热点。房主选「创建房间」并告诉同学屏幕上的 6 位房间号，同学选「加入房间」，从搜索结果里选中对应房间并确认。网络限制自动搜索时，可以手动输入房主 IP 和房间号，也可以用浏览器打开房主分享的加入地址。

## 构建和发布

在 Windows 上使用 JDK 17、Android SDK Platform 35 和 Build Tools 35.0.0，运行 `.\build-apk.ps1 -Sdk <SDK目录> -Jdk <JDK目录>`。签名后的 APK 位于 `dist/`。

运行 `node --test tests/billiards.test.cjs` 可检查球体碰撞、袋口、加塞反弹和斯诺克判罚。

发布新版时，递增 `app/AndroidManifest.xml` 中的 `versionCode`，更新 `versionName`，然后沿用同一枚签名密钥打包。在 `CHANGELOG.md` 中补充中文更新说明，再把本次条目放在 GitHub 正式 Release 的 `## 更新日志` 下。标签使用 `v版本号`，附件使用 `Qingtai-版本号.apk`。`Sync Gitee` 工作流会同步 `main`、标签、发布说明和已签名 APK。需要补发某个版本时，可以在 Actions 手动运行该工作流并填写版本标签。发布权限使用仓库机密 `GITEE_TOKEN`。
