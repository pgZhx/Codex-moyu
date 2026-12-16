# 在 Windows 上预览 Mac 面板

这套开发工具直接加载 `scripts/MacPanel.html`，使用包内字体、玻璃水面、小鱼动画和真实的 `bin/panel.mjs` 消息桥。WebKit 在离线环境中运行，演示配置、事件登记和网站列表都在临时目录里。接入、解除、环境检查和切换后台不会传给本机应用。不要在演示界面输入个人信息。

## 导出单文件交互演示

在项目根目录运行 `node dev/export-demo.mjs`，生成 `.local/preview/Try.html`。双击即可离线试用，也可以只复制这一个文件到另一台电脑。生成工具只需要 Node.js，接收者用浏览器打开即可。

演示页与 Mac 应用共用 HTML、配色、控件和动效，窗口会按可用空间等比缩放。操作仅修改内存里的示例数据，刷新即可重置。不会打开网站、读取个人配置或接入真实应用。它只嵌入两份公开的 Moyu Serif 字体及其 OFL 许可。演示代码和本机验证工具都不进入运行版 ZIP。

完成下方的 WebKit 准备步骤后，可运行 `node dev/verify-demo.mjs`。Windows 可追加 `--edge` 使用本机 Edge 再测一次。检查覆盖断网加载、字体清单、表单、外观切换、刷新重置及窄窗口显示。

## 初次准备

需要 Node.js 22 或更新版本。从仓库根目录运行下面的 PowerShell 命令。首次下载需要联网，浏览器及工具都装在 Git 忽略的 `.local` 目录里。使用桌面插件本身不需要这些开发依赖。

```powershell
npm install --prefix .local/webkit-tools --no-save --ignore-scripts playwright@1.66.0
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.local\webkit-tools\browsers'
node .local/webkit-tools/node_modules/playwright/cli.js install webkit
```

## 可交互预览

双击 `dev\preview-mac.cmd`。如果有本地 `fonts/AnthropicSerif.ttf`，启动器会一起加载。切换页面、编辑网站、保存偏好都只影响本次预览。关闭窗口后，临时设置会被清理。

```powershell
.\dev\preview-mac.cmd --dark
```

## 回归测试与截图

```powershell
node dev/verify-mac-ui.mjs
node dev/verify-mac-ui.mjs --with-anthropic
```

第一条使用公开包的字体，第二条需要本地的可选字体。脚本会从首次使用开始，检查三种外观选择、两套配色、默认与小尺寸布局、帧变化、按压与跟光、拖动与取消、键盘选择、弹窗焦点恢复、数字范围、减少动态效果、联动开关、短时专注、重复网址、撤销、排序及设置保存。每次运行结束时打印本次截图目录。

此测试覆盖 WebKit 内容及 Node 消息。Swift 编译、AppKit 窗口、系统权限、桌面任务事件、浏览器收起与回焦仍需在 Mac 上通过 `check.command` 和真实桌面任务验证。
