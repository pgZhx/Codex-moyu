# 小鱼与水面动效

小鱼的造型、材质与运动由项目中的 [Blender 脚本](../scripts/render-fish.py) 生成。头戴耳机、镜片、尾鳍和侧鳍是分开的三维物体。每次循环 3 秒，身体轻微起伏，尾鳍摆动两次。

Windows 和 macOS 共用 `fish.png` 静帧以及 `swim.png` 图集。图集横向 9 帧、纵向 8 行，每帧 384 × 288 像素，按行从左向右排列。小鱼只在概览面板位于前台时播放。界面动效关闭、系统要求减少动画或图集缺失时，使用静帧。两张图均随便携包离线提供。

## 重新渲染

正常使用无需安装下列开发工具。以下命令在独立的工作目录中执行，用本机仓库的绝对路径替换 `/path/to/Codex-moyu`。使用 Python 3.13 虚拟环境与 Node.js 22 或更高版本。

```sh
python -m pip install bpy==5.1.2 "numpy<2.5"
python /path/to/Codex-moyu/scripts/render-fish.py frames --device OPTIX --samples 48 --size 576 --frames 72
npm install --no-save sharp@0.34.5
node /path/to/Codex-moyu/scripts/pack-fish.mjs frames
```

支持的 NVIDIA 设备可用 `--device OPTIX`。本次图集在 Colab T4 上用 Cycles 渲染，只需上传渲染脚本，再下载生成的 `fish-000.png` 至 `fish-071.png`，在本机执行最后两步。打包脚本默认更新仓库的 `art` 目录，也可用第二个参数指定输出目录。

## 玻璃水面

[玻璃场景](../scripts/render-glass.py) 用闭合截面的三维曲面模拟两层水波，分别为浅色与深色模式布光。两张 1376 × 500 的 PNG 分别是 `tide.png` 和 `tide-night.png`。面板将它们作为独立的景深层，指针移动时水面、背景和气泡的位移幅度不同。小鱼和气泡共用 24 fps 时钟。

```sh
python /path/to/Codex-moyu/scripts/render-glass.py glass --device OPTIX --samples 128 --scale 2
node /path/to/Codex-moyu/scripts/render-studio.mjs glass
```

第二条命令通过 Node 内置模块生成两张 1488 × 1071 的整窗背景 `studio.png` 和 `studio-night.png`。滑动与按压时，控件边缘会放大和偏移其所在位置的纹理。背景不含文字或用户数据，面板不需要截取屏幕。

确认效果后，把 `glass` 里的四张图复制到本目录。0.5.1 的两张三维水面由 Colab Tesla T4 使用 Cycles OptiX 渲染。日常使用不需要网络、Blender 或独立显卡。
