# 青台

安卓横屏 2D 台球游戏，支持中式八球、15 红球斯诺克、自由练习、同机双人和局域网对战。

## 0.11.0 拉杆与出杆

在球台右侧按住球杆向下拉，松手时看顶部数字。0% 取消，1%～20% 保持力度，调整瞄准和击点后点「出杆」。21%～100% 自动出杆。锁定后仍可重新拉杆，向上拖回零即可取消。游戏保持静音，Android 触觉跟随系统策略。

本次包含原生改动，需完整 APK。浏览器访客请重新打开房主链接。开发入口、模拟器与桌面测试结果见 [开发报告](开发报告-0.11.0.md)。

## 安装和更新

从 [Gitee 发行版](https://gitee.com/gsn6325/qingtai-billiards/releases/latest) 或 [GitHub Releases](https://github.com/Kirin6325/qingtai-billiards/releases/latest) 下载 `Qingtai-版本号.apk`。从 APK 0.7.0 开始，打开青台会自动检查并应用已签名的游戏内容更新。对局中下载的资源会等回到首页再生效。没有网络或新资源启动失败时，仍可使用本地可用版本。

热更新完成后，游戏内会显示完整中文日志，点「关闭」后收起。安卓原生功能有新版本时，首页的「软件更新」也在游戏内显示版本和日志。点「更新」后按 Android 的系统提示完成安装，也可设置自动下载新版 APK。两个更新渠道都优先使用 Gitee，GitHub 提供备用下载。 [更新日志](CHANGELOG.md)

游戏和局域网房间可以离线使用。联机时两台设备连同一个 Wi‑Fi 或热点。房主选「创建房间」并告诉同学屏幕上的 6 位房间号，同学选「加入房间」，从搜索结果里选中对应房间并确认。网络限制自动搜索时，可以手动输入房主 IP 和房间号，也可以用浏览器打开房主分享的加入地址。

## 球台尺寸

| 模式 | 台面内沿（毫米） | 球径（毫米） | 角袋（毫米） | 中袋（毫米） | 库高（毫米） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 中式八球 | 2540 × 1270 | 57.15 | 84 | 86 | 42 |
| 斯诺克 | 3569 × 1778 | 52.5 | 83 | 87 | 39.5 |

台面、袋口和库高采用 GB/T 22751—2008 表 1 的标称尺寸。中式八球球径参考 WPA《Rules of Heyball》。斯诺克的台面与六袋布置同时参照 WPBSA 规则。 [国标表 1](https://i7.antpedia.com/standard/files/pdfs_ora/CN-GB/9c3/GB_T%2022751-2008_488.pdf#page=2) · [WPA 中式八球规则](https://wpapool.com/wp-content/uploads/2025/08/250816-Rules-of-Heyball.pdf) · [WPBSA 斯诺克规则](https://www.wpbsa.com/rules/)

游戏以两侧库边圆弧末端之间的距离表示袋口宽度。公开规则给出台面和袋口的基准，胶边回转角、圆弧半径、石板切口、袋内皮口和胶边接触高度采用游戏内近似。绘制、碰撞和瞄准使用同一套轮廓。

## 构建和发布

在 Windows 上使用 JDK 17、Android SDK Platform 35 和 Build Tools 35.0.0，运行 `.\build-apk.ps1 -Sdk <SDK目录> -Jdk <JDK目录>`。签名后的 APK 位于 `dist/`。

运行 `node --test tests/*.test.cjs` 可检查球体碰撞、袋口、加塞反弹和斯诺克判罚。参见[第二代物理引擎说明](PHYSICS.md)、[基准与验收报告](VALIDATION.md)和[本地调试页](tools/physics.html)。

### 游戏内容更新

只有 `app/assets` 里的游戏 HTML、CSS 或 JavaScript 变化时，优先发布热更新。选择高于当前游戏版本的版本号，整理中文更新日志，然后运行 `python scripts/build-hot-update.py --version <游戏版本> --notes-file <更新说明>`。脚本会比对当前 APK 标签，发现原生代码或打包配置也变化时会停止。用 `--key` 指定本机的热更新私钥，或者使用 `%LOCALAPPDATA%\CueRoomBuild\release-keys\qingtai-content-rsa.pem`。提交 `updates/latest.qtp` 和对应源码到 GitHub `main` 后，现有工作流会将它们同步到 Gitee。热更新不需要创建 GitHub Release。

### APK 更新

修改安卓原生代码、Manifest、原生局域网功能或热更新加载协议时，递增 `app/AndroidManifest.xml` 中的 `versionCode`，让 `versionName` 高于当前已发布的游戏版本，再沿用同一枚 APK 签名密钥打包。在 `CHANGELOG.md` 中补充中文更新说明，把本次条目放在 GitHub 正式 Release 的 `## 更新日志` 下。标签使用 `v版本号`，附件使用 `Qingtai-版本号.apk`。`Sync Gitee` 工作流会同步 `main`、标签、发布说明和已签名 APK。需要补发某个版本时，可以在 Actions 手动运行该工作流并填写版本标签。发布权限使用仓库机密 `GITEE_TOKEN`。
