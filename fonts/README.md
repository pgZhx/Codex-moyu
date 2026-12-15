# 控制面板字体

两端都从解压目录读取字体。Windows 使用 WPF 的本地字体目录，Mac 使用离线的 WebKit 字体资源。字体只用于本工具，不写入系统字体目录，也不访问在线字体服务。

## 公开版

`MoyuSerif-Regular.ttf` 和 `MoyuSerif-Bold.ttf` 是从 Noto Serif SC 2.02 按界面用途精简、固定字重并重新命名的衍生字体，字重分别为 500 和 600。原字体 © 2017–2023 Adobe。两份衍生字体继续使用 [SIL Open Font License 1.1](OFL.txt)。[上游字体项目](https://github.com/notofonts/noto-cjk/tree/main/Serif) 提供更多字重和完整字库。

字库覆盖界面文字、GB 2312 一级汉字和常用标点。自定义的网站名称如果包含其他字形，系统会尝试补全。要更新字体子集，用开发环境的 Python 和 fonttools 4.69.1 运行以下命令。终端所在目录应为项目根目录。

```sh
python scripts/subset-fonts.py path/to/NotoSerifSC-VF.ttf
```

## 可选的 Anthropic Serif

本机已安装 Anthropic Serif 时，面板会优先考虑它显示英文和数字。中文继续使用 Moyu Serif。授权允许的情况下，也可将原始可变字体放在 `fonts/AnthropicSerif.ttf`。使用 `npm run pack -- --with-anthropic` 或 `npm run pack:mac -- --with-anthropic` 构建单独的 `-anthropic.zip`，无需在使用者电脑上安装字体。

Anthropic Serif 的权利归原权利人所有，不适用本目录的 OFL。默认构建不会读取这份可选字体。字体文件及相应的可选包均由 Git 忽略。对外分享前请核实该字体的再分发许可。
