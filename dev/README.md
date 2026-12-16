# 在 Windows 上预览 Mac 面板

这套开发工具直接加载 `scripts/MacPanel.html`，使用包内字体、玻璃水面、小鱼动画和真实的 `bin/panel.mjs` 消息桥。WebKit 在离线环境中运行，演示配置、事件登记和网站列表都在临时目录里。接入、解除、环境检查和切换后台不会传给本机应用。不要在演示界面输入个人信息。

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
