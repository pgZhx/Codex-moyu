# Codex Moyu · 摸鱼助手

把等 AI 的几分钟用来休息。提交任务后，Codex Moyu 等待 **5 秒**，再打开你选的网站。任务结束或需要你回来操作时，它会尝试暂停音视频、收起专用浏览器，并把焦点还给发起任务的应用。短任务直接跳过，倒计时内切到别的应用也会跳过。

**0.5.1** 支持 Windows x64 和 macOS 测试版。界面以米白、陶土橙为主色。左下角可固定浅色、固定深色或跟随系统。可单独接入 Codex、Google Antigravity（反重力），也可以同时接入两者。每次只跟随一个前台任务。

![Windows 联动概览，小鱼动效与演示数据](docs/images/control-panel.gif)

*[Windows 浅色](docs/images/control-panel.png) · [Windows 深色](docs/images/windows-dark.png) · 使用独立测试配置，次数、时长与接入状态用于演示。*

## 第一次使用

1. 从 [便携包目录](https://github.com/pgZhx/Codex-moyu/tree/main/releases) 选择对应平台的 0.5.1 ZIP，完整解压到一个固定、可写的位置。也可使用本仓库的源码。请勿直接在压缩包中运行。
2. Windows 双击 `control.cmd`，Mac 先运行 `check.command` 再打开 `control.command`。没有 Node.js 时，请安装 [Node.js 22 或更新版本](https://nodejs.org/)。运行版不需要 `npm install`。
3. 进入 **应用接入**，选择一个已安装的桌面应用，点击 **检查环境**，再点击 **接入应用**。想先观察事件，可以选 **仅诊断**，此时只记本机活动，不打开网站。
4. 接入 Codex 后，请在它的 Hooks 设置或 CLI 的 `/hooks` 中核对并信任 Codex Moyu 的 5 个事件。Windows 也可双击 `review-hooks.cmd`。接入 Antigravity 后新建对话，必要时重启应用。接入数量只表示配置已写入，应用是否加载、信任仍需在对应应用中确认。
5. 在 **休息网站** 选择网站并保存，在首页确认联动已开启。回到已接入的桌面应用，保持它在前台，提交一个需要几秒以上的任务。网站首次登录、首次播放可能需要手动完成。

### 平台要求

| 平台 | 运行环境 | 启动与检查 |
| --- | --- | --- |
| Windows 10 / 11 x64 | Microsoft Edge、Windows PowerShell 5.1、系统 .NET Framework 4.x 的 C# 编译器、Node.js 22+ x64 | `control.cmd`、`check.cmd`、`check.cmd --antigravity` |
| macOS 测试版，Apple Silicon / Intel | Node.js 22+、Microsoft Edge 或 Google Chrome、Apple Command Line Tools | `control.command`、`check.command` |

Windows 启动器会查找 PATH、常规安装目录和 Codex 随附的兼容 Node。建议安装到普通路径，例如 `D:\Apps\Codex-moyu`，避开 `&`、`%`、`!`、括号等命令行特殊字符。更新 Codex 后若原 Node 路径失效，请重新接入。

Mac 首次启动时会在 `.local/native` 编译 Swift 助手。若缺少工具，请在终端执行 `xcode-select --install` 并完成系统安装。若源码解压后缺少可执行权限，可以从项目目录运行 `/bin/sh ./check.command` 和 `/bin/sh ./control.command`。请按系统提示审核下载内容。

![macOS WebKit 面板预览](docs/images/mac-panel.png)

*Mac 面板提供和 Windows 相同的三种外观选项。上图和[深色预览](docs/images/mac-dark.png)由 Windows 上的 WebKit 渲染。已验证面板与 Node 通信、设置保存及启动脚本参数转发，尚未在 Mac 上编译、测试真实窗口和多桌面切换。Mac 按应用实例回焦，可能回到同一应用的其他窗口。*

## 试试新界面

- 点击左下角的「浅色」即可保持米白底，即使系统是深色也可以。选择「自动」恢复跟随系统。外观单独保存在本机的 `.local/panel-appearance.json`，不影响未保存的网站和联动偏好。
- 在首页移动指针，观察背景、水面和气泡的相对位置。按钮边缘会折射背后的水波，按下时高光展开，松手后回弹。
- 按住「自动续播」等开关，拖动滑块并松手切换。拖出控件或按 `Esc` 可取消。关掉后再打开，如果没有其他修改，就不再提示保存。
- 按住侧栏里的选项向上或向下拖动，松手切页。在「联动偏好」中可以横向拖动两组选择器。拖出控件或按 `Esc` 可取消，点选方式仍然可用。
- 在「联动偏好」里关闭「界面动效」可以立刻预览静态界面，点击「保存更改」后保留偏好。面板遵循系统的减少动画设置。系统减少透明效果时，玻璃底色会变实。
- 所有界面资源都在本机。两层玻璃水面已预先渲染，桌面端只处理跟光、视差和交互动效，无需登录 Colab 或安装独立显卡。

## 日常操作

| 想做什么 | 在哪里设置 |
| --- | --- |
| 确认版本 | 左下角显示当前面板版本。后台启动后会比对版本，点击「切换到新版后台」可在空闲时使用原目录的新代码 |
| 今天先不弹窗 | 首页选择「专注 30 分钟」，可随时结束专注。长期停用选「关闭联动」 |
| 只跳过这一次 | 点击「收起本轮」。如果应用还在等输入，可点「结束等待」释放本轮联动，原任务继续保留 |
| 管理网站 | 最多 8 个，支持 HTTP 和 HTTPS。输入域名自动补齐 HTTPS，可快速添加、启停、排序、编辑和撤销移除 |
| 调整打开时机 | 「联动偏好」里设置 0–300 秒。0 秒表示立即打开 |
| 限制休息时长 | 设为 1–180 分钟，到时提前收起。0 表示不限时，任务结束仍会收起 |
| 选择打开方式 | 全部打开、依次轮换或随机一个。随机模式会尽量避开上一个网站 |
| 控制回焦 | 默认「智能回焦」，只在专用浏览器位于前台时返回。另有「总是返回」与「仅收起」 |
| 减少动画 | 关闭「联动偏好」里的「界面动效」并保存。网站的自动续播开关独立生效 |
| 查看发生了什么 | 首页显示当天已结束的休息次数与累计时长，「最近活动」保留最近 25 条摘要 |

网站与偏好一起保存。界面动效即时预览，网站及任务偏好从下一轮任务生效。关闭面板不影响后台联动。Windows 最小化到系统托盘后，双击图标可重新打开，右键可切换开关、专注或收起本轮。

![网站管理](docs/images/site-settings.png)

![联动偏好](docs/images/preferences.png)

Windows 与 Mac 默认跟随系统的浅色或深色外观。两端共用一套[离线小鱼动效](art/README.md)，每秒 24 帧，3 秒循环。离开概览、切到其他应用或最小化时会暂停，系统启用减少动态效果时仅显示静帧。倒计时和限时休息时，概览底部的细线会显示进度。

两端面板采用本地衬线字体和陶土橙配色。公开包内置基于 Noto Serif SC 精简的 Moyu Serif，安装了 Anthropic Serif 的电脑会优先用它显示英文与数字。无需联网加载字体。[字体来源、许可和可选打包方法](fonts/README.md)

| 快捷键 | 操作 |
| --- | --- |
| `Ctrl+1` 至 `Ctrl+5` | 切换五个页面 |
| `Ctrl+Enter` / `Ctrl+P` | 切换联动 / 收起本轮或结束等待 |
| `Ctrl+N` / `Ctrl+Z` | 网站页新增 / 撤销移除 |
| `Ctrl+S` / `Esc` | 保存网站和偏好 / 关闭弹窗或取消拖动 |
| `F5` | 刷新状态 |

Mac 将 `Ctrl` 换为 `⌘`，刷新使用 `⌘R`。

## 应用接入的差异

- **Codex 桌面端** 使用 [Codex Hooks](https://learn.chatgpt.com/docs/hooks) 的 `UserPromptSubmit`、`PermissionRequest`、`Stop`、`Interrupt` 和 `SessionEnd`。写入 `CODEX_HOME` 指向目录的 `hooks.json`，未指定时使用 `~/.codex/hooks.json`。审批仍由你处理。
- **Antigravity 桌面端** 需要 2.38 或更新版本。使用 [Antigravity Hooks](https://antigravity.google/docs/hooks/) 在 `~/.gemini/config/hooks.json` 的独立 `codex-moyu` 组登记 3 类事件。首次 `PreInvocation` 开始，`PreToolUse` 匹配到 `ask_question` 或收到 `Stop` 时收起。过滤能识别的子任务和 CLI 事件。它无法覆盖所有权限弹窗，遇到未被识别的弹窗请手动收起本轮。
- 两种接入各自独立。当前任务工作或等待期间，其他会话的事件不会接管它。请从可见的桌面应用操作，后台自动化、终端和网页端不在支持范围内。
- 部分网站的自定义播放器、直播、受保护视频、自动播放限制及系统窗口策略会影响暂停、续播或回焦。工具不会自动同意任何授权。可在面板查看状态或手动切回原应用。

## 旧版迁移、诊断与移除

**从旧版升级** 时，先保存修改并退出面板。若 Windows 面板已最小化，请右击托盘图标选择「退出面板」。保留自己的 `moyu.config.json`、`.local` 和浏览器资料，更新原目录中的程序、字体和 `art` 资源。再次打开面板后，可以在左下角核对版本，后台空闲时可切换到本地新版。

**从 0.3 升级** 时，先让旧任务结束，关闭旧面板并备份 `moyu.config.json`。在原目录运行 `node bin/moyu.mjs stop` 正常停止控制器，再更新程序文件，保留原配置与 `.local`。源码原地更新后可直接打开面板。如果仍有旧后台运行，面板会在它空闲时显示「切换到新版后台」。此操作只使用本地文件，保留开关、网站和事件接入。更换安装目录前，请先在旧目录解除原有接入，再到新目录重新接入。不要同时运行两个副本。

- 首次安装会合并现有 Hooks。有原文件时，修改前先在本机 `backups` 目录保存副本。安装和重新接入会保留原来的联动开关。
- 没有反应时，先检查是否启用、是否处于专注或诊断模式、是否有启用的网站，再检查应用内信任和「最近活动」。缺少事件或启动器时，请选择「修复接入」。联动会跳过不完整的接入，防止窗口打开后收不到停止事件。若配置文件本身损坏，请先修正 JSON 格式。
- 在「应用接入」选择「解除接入」只移除对应应用的登记。`uninstall.cmd` 或 `uninstall.command` 会解除本工具的全部接入。浏览器登录资料、备份和统计会保留。
- Windows 数据位于 `%LOCALAPPDATA%\CodexMoyu`，Mac 位于 `~/Library/Application Support/CodexMoyu`。专用浏览器有独立用户目录，通过本机回环端口控制。不要在专用窗口中处理敏感业务。
- 插件不把提示词、工具输入、对话正文、会话 ID 或网址写入活动日志。配置文件包含网站列表，浏览器仍会保存自己的 Cookie、历史等数据。请勿分享个人配置、`.local` 或本机数据目录。

## 命令行和开发

```sh
node bin/moyu.mjs help
node bin/moyu.mjs doctor
node bin/moyu.mjs doctor --antigravity
node bin/moyu.mjs status
node bin/moyu.mjs logs
node bin/moyu.mjs snooze 30
node bin/moyu.mjs pause
node bin/moyu.mjs sites list
```

```sh
npm test
npm run smoke-panel
npm run smoke
npm run smoke-controller
npm run smoke-antigravity
npm run verify:mac
npm run pack
npm run pack:mac
```

`npm test` 使用测试配置。`smoke-panel` 在 Windows 上编译并渲染面板。三个浏览器和控制器测试使用独立的临时浏览器资料和本地页面，会短暂切换窗口。后两个测试需要先打开对应的桌面应用，使用模拟事件，不发送真实任务。`verify:mac` 只在 Mac 上执行基础检查。

`pack` 和 `pack:mac` 在 `releases` 生成 ZIP 及同名 `.sha256`。打包采用固定公开清单，另行生成全新配置，不读取个人网站列表。Windows 用 `Get-FileHash .\文件名.zip -Algorithm SHA256` 与校验文件对比，Mac 可用 `shasum -a 256 -c 文件名.zip.sha256`。解压目录内的 `MANIFEST.sha256` 提供逐文件校验。

## 为什么做它

写代码时，发完 Prompt 就想拿手机歇一会儿。一不留神，任务早结束了，自己还在往下刷。让小鱼盯着进度，等到该回来时帮你把视频收起来。

![程序员休息，小鱼盯着桌面任务进度的功能示意图](docs/images/codex-moyu-scene.png)

[查看更新记录](CHANGELOG.md)
