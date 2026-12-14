# Codex Moyu

Windows 上的 Codex 桌面摸鱼助手，版本 **0.3.0**。提交 Prompt 后，在专用 Edge 窗口打开配置的网站；Codex 完成、请求审批、中断或结束会话时，尝试暂停媒体、收起窗口并切回 Codex。

支持多个网站窗口，最多 8 站。首次 Hooks 信任、网站登录和部分播放器的首次播放需要手动完成，不是完全无人值守工具。

仓库：<https://github.com/pgZhx/Codex-moyu>

## 为什么做这个小工具？

Vibe Coding 时，我们常常把 Prompt 发给 Agent，就顺手拿起手机刷一会儿。本来只是想等它干完活，结果 Agent 早已结束，自己却还沉浸在视频里，下一步迟迟没开始，时间就这么溜走了。

所以我们做了 **Codex Moyu**：给等待时的休息配一个“小监工”，替你盯着 Agent 的任务状态。发出 Prompt 后，它会自动唤起专用 Edge 窗口，打开你配置的抖音、小红书、YouTube 等网页；这一轮工作结束后，尝试暂停媒体、最小化娱乐窗口，再把 Codex 桌面端带回前台，让你更容易接着往下做。

想看什么由你配置，什么时候该回来交给任务状态提醒。小监工只监听 Codex 的原生 Hooks 事件，不监控你的手机或个人内容，也不会控制手机里的视频。

![程序员在电脑前轻松看视频，旁边的小监工盯着 Codex 任务进度；Agent 结束后暂停娱乐窗口并回到 Codex](docs/images/codex-moyu-scene.png)

*程序员负责休息，小监工负责盯进度。图为功能示意，实际界面以 Codex 和网站为准。*

## 环境要求

- Windows 10/11 x64、Microsoft Edge、支持原生 Hooks 的 Codex 桌面端。
- Windows PowerShell 5.1，以及 Windows 系统 .NET Framework 4.x 的 `csc.exe`。
- 可用的兼容 Node.js：启动器优先查找 PATH 和常规安装位置中的 Node.js 22+，也会探测 Codex 自带的兼容 Node。

不需要管理员权限。ZIP **不捆绑 Node、Edge 或 Codex 二进制**；找不到兼容 Node 时只会提示自行安装，可从 [Node.js 官网](https://nodejs.org/)获取。不会自动下载 Node，也不会修改全局 Node 环境。

若使用 Codex 自带 Node，Codex 升级并清理旧运行时后，可能需要重新运行 `install.cmd` 刷新本机 Node 路径；使用独立安装的 Node.js 可减少对该版本路径的依赖。

## 便携 ZIP 与校验

在仓库页面下载：[便携 ZIP](releases/codex-moyu-0.3.0-windows-x64.zip) · [SHA256 校验文件](releases/codex-moyu-0.3.0-windows-x64.zip.sha256)。

在 ZIP 所在目录打开 PowerShell：

```powershell
Get-FileHash ".\codex-moyu-0.3.0-windows-x64.zip" -Algorithm SHA256
```

将输出的哈希与 `.sha256` 文件中的值核对；不一致时不要使用。SHA256 用于校验文件完整性，**不是代码签名**。遇到 SmartScreen 提示时先核实来源与文件，不要关闭系统防护。

完整解压后，顶层目录为 `codex-moyu-0.3.0-windows-x64`。把它放在普通的本机可写目录，不要放入只读的 Program Files，也不要直接在 ZIP 内运行脚本。

路径支持中文和空格；当前安全校验不支持 `& | < > ( ) ^ % ! $`、反引号、双引号等特殊字符。解压路径及所选 Node 路径都应避开这些字符。

> 安装后 Hooks 使用绝对路径，请勿删除或移动原目录。换目录或更新包前，建议先用旧副本卸载，再解压、安装新副本。同一台电脑的同一用户只保留一个活跃副本。

## 一键安装与首次使用

1. 进入解压目录，双击 **`check.cmd`** 检测环境；按提示补齐缺失项。
2. 双击 **`install.cmd`** 安装并启用 `live` 窗口联动。安装会先备份、再合并当前用户的 Hooks，保留其他 Hooks；不修改 Codex 权限模式或 Windows 执行策略。
3. 双击 **`review-hooks.cmd`**，启动已安装 Codex 桌面端自带 CLI 的正常 Hooks 审核流程。
4. 在 CLI 中输入 **`/hooks`**，逐项检查标为 **Codex Moyu** 的以下 5 个事件：
   - `UserPromptSubmit`
   - `Stop`
   - `PermissionRequest`
   - `Interrupt`
   - `SessionEnd`

   核对命令指向你刚安装的解压目录下的 `.local\hook.cmd`，只信任本工具对应的这些命令，不要顺带批准其他未知 Hooks。工具不会自动审批，也不会绕过 Codex 的 trust 机制。
5. 审核完成后，回到 Codex 桌面端，**新建一个无关联项目的会话**测试。首次发送 Prompt 时保持 Codex 在前台，以便绑定正确窗口。
6. 专用 Edge 打开后，自行登录网站；如播放器未自动播放，手动点击一次。

已完成真实桌面验证的内置 Codex CLI 版本是 **0.177.4**，其启动时会提示 `Hooks need review`，需完成上述审核；其他版本建议先使用下方的 `--probe` 验证事件。若当前目录未受信任，可先返回 **Agent Command Center**，再审核用户级 Hooks；无需为了本工具信任其他项目。

### 先观察事件，不操作窗口

在解压目录的 PowerShell 中运行：

```powershell
.\install.cmd --probe
```

`probe` 仅记录事件，不操作窗口，仍需正常审核 Hooks。可用 `node bin/moyu.mjs logs` 查看记录。验证后重新双击 `install.cmd` 切换到 `live`；如 Codex 再提示审核，按正常流程处理。

## 明显的开启 / 关闭开关

**双击解压目录里的 `control.cmd`**，打开本机开关面板。大按钮直接显示当前是“已开启”还是“已关闭”，不用记命令；也可以把这个文件的快捷方式放到桌面，方便随时打开。

- **关闭摸鱼联动**：保存关闭状态，通知正在运行的控制器暂停媒体、收起专用娱乐窗口；以后发 Prompt 不再自动弹出。
- **开启摸鱼联动**：从下一次提交 Prompt 生效，不会立刻打开视频，也不会恢复已经结束的旧回合。
- **关掉面板不等于关闭联动**：设置会保存在本机配置中，重新打开面板仍显示原来的状态。
- 面板会提示未安装 Hooks、诊断模式、控制器无法连接等情况；如果无法确认后台已暂停，会明确提示你手动检查，不会假报成功。

开关不会更改网站列表、删除登录数据、自动信任 Hooks 或修改 Codex 的权限模式。只有本机原生窗口，不新增网页端口，也不涉及局域网设备。

## 日常使用与网站配置

网站配置保存在**解压目录的 `moyu.config.json`**，默认抖音 `https://www.douyin.com/`。可编辑其中的 `sites`，换成自己填写的小红书、YouTube 等完整 HTTP(S) 网址；最多配置 8 站，不接受带用户名、密码的网址。

也可在解压目录运行：

```powershell
node bin/moyu.mjs sites add "完整网址" "名称"
node bin/moyu.mjs sites list
node bin/moyu.mjs reload
```

将占位文字替换为实际网址和名称；`sites add` 添加而非替换默认站点。直接编辑配置后，运行 `reload` 通知正在运行的控制器。

启用多站点时，每站一个专用窗口，统一暂停和收起。专用 Edge 使用独立用户目录，不读取日常 Edge 的登录数据；登录状态留在本机，首次需自己登录。

### 可选命令

以下命令在解压目录执行；直接使用 `node` / `npm` 需要它们在当前终端可用。启动器能找到 Codex 自带 Node，并不代表终端 PATH 中已有这些命令。

| 命令 | 用途 |
| --- | --- |
| `npm run control` | 打开开启/关闭面板，与双击 `control.cmd` 相同 |
| `npm run pause` | 暂停媒体、收起专用窗口并尝试切回 Codex；也可用 `node bin/moyu.mjs pause` |
| `node bin/moyu.mjs disable` | 停用联动并暂停窗口 |
| `node bin/moyu.mjs enable` | 重新启用，下一次新回合生效 |
| `node bin/moyu.mjs reload` | 重新加载配置 |
| `node bin/moyu.mjs status` | 查看状态，不显示控制令牌 |
| `node bin/moyu.mjs logs` | 查看近期事件 |
| `node bin/moyu.mjs help` | 查看 CLI 帮助和更多网站管理命令 |

### 使用边界与排查

- **安装后没反应**：先运行 `check.cmd`，确认完成 `/hooks` 审核，再新建桌面会话测试；检查是否仍处于 `probe` 或停用状态。
- **只跟踪一个会话**：当前跟踪会话结束前，其他会话不会触发切换；不支持并行会话独立联动。
- **审批后不自动重开**：请求审批时先暂停；批准后不会立即重新弹出娱乐窗口，下一次提交 Prompt 才恢复。
- **回焦有限制**：Windows 可能阻止程序抢焦点。恢复失败时会记录并闪烁提醒，不永久置顶；必要时手动切回 Codex。
- **暂停不等于冻结进程**：工具尝试暂停 HTML 音视频和已跟踪的 Web Audio；非标准播放器、跨域框架、站点更新或自动播放限制可能影响暂停与续播，需要实际测试。
- Hooks 或控制器异常时，可手动关闭专用 Edge 窗口，不必终止 Codex。网站和 Codex 正常功能仍需联网，不承诺断网可用。

## 一键卸载、更新与数据清理

双击原解压目录中的 **`uninstall.cmd`**：

- 仅移除本工具注册的 Hooks，并正常停止本工具控制器。
- 保留其他 Hooks、浏览器登录数据及本机备份、日志。
- 不卸载 Edge、Node 或 Codex，也不强杀它们的进程。

卸载完成后可自行删除解压目录。更新或换目录时，先卸载旧副本，再安装新副本，按提示重新审核 Hooks。请先卸载本工具，再移除 Node/Codex；否则启动器可能找不到执行卸载所需的 Node。

**可选的彻底数据清理（不是默认卸载行为）：** 若确实要清掉网站登录数据，先关闭本工具的专用 Edge，再手动删除 `%LOCALAPPDATA%\CodexMoyu`。这会一并删除该目录中的登录数据、备份、日志和其他运行数据；请先确认不再需要。

## 隐私与安全

- 发布 ZIP 从固定白名单生成，并写入干净配置；不读取或打包 `.local`、`.git`、用户目录、cookies、`controller.json` 控制令牌、截图或日志。分发请使用生成的 ZIP，不要直接压缩已使用的工作目录。
- 在使用者自己的电脑安装后，独立生成当前机器的绝对路径注册和随机控制令牌；运行数据默认存放在 `%LOCALAPPDATA%\CodexMoyu`，安装生成的 Hook 启动脚本位于解压目录的 `.local`。
- 控制接口仅监听 `127.0.0.1`，使用令牌鉴权，不提供局域网控制；这不代表网站或 Codex 不联网。
- 不共享或迁移当前电脑的登录数据、控制凭据。反馈问题前自行检查并脱敏日志，不要上传整个本机数据目录。

## 源码测试与打包

CLI 源码没有 npm 依赖，无需运行 `npm install`。开发时准备好 Node.js 22+ 与 npm，在仓库根目录执行：

```powershell
npm test
npm run pack
```

`npm test` 运行自动化测试，Windows 安装/卸载测试需要满足上方环境要求；`npm run pack` 重新生成上述干净 ZIP 和 SHA256 校验文件。自动化测试不能代替真实 Codex Hooks 审核、Windows 回焦和各站播放器的手工验证。

ZIP 内的 `MANIFEST.sha256` 列出每个公开文件的摘要；构建只读取固定白名单，不读取当前机器的 `moyu.config.json`。每次打包都会重新生成默认抖音配置，并保留 `probe` 初始模式，不携带构建者自定义网址、浏览器路径或已启用状态。
