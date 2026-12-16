# 安装 3D 徒步纪行

## 从链接安装

仓库根目录就是技能目录。请根据当前客户端的配置确定个人技能目录，已有同名技能时先备份到技能目录之外。

- 支持仓库链接时，导入 `https://github.com/yuyuan13/hike-3d-map`，选择仓库根目录。
- 使用 Git 时，在个人技能目录中执行 `git clone --depth 1 https://github.com/yuyuan13/hike-3d-map.git hike-3d-map`。
- 没有 Git 时，[下载 ZIP](https://github.com/yuyuan13/hike-3d-map/archive/refs/heads/main.zip)，解压后将顶层文件夹改名为 `hike-3d-map`，移入个人技能目录。

进入 `hike-3d-map`，确认 `SKILL.md` 与 `assets/`、`references/`、`scripts/` 同级。重新加载技能或新开对话。

## 配置生成环境

确认当前目录含有 `SKILL.md`。推荐 Python 3.11 或 3.12。可复用已有环境或创建独立环境。如果技能目录只读，将下面的 `.venv` 换成工作区内可写的虚拟环境绝对路径。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install "Pillow>=9.1" tzdata pillow-heif
.venv/bin/python -B scripts/check_env.py
```

Windows 将 `python3` 替换为 `py -3`，将 `.venv/bin/python` 替换为 `.venv\Scripts\python.exe`。后续生成也用该解释器。如果视频工具仅安装在虚拟环境中，请先激活该环境。

HEIC 照片需要 pillow-heif。视频需要将 ffmpeg 和 ffprobe 加入 PATH，并确保支持 libx264 和 PNG 编码。检查脚本验证基础依赖、文件和程序是否存在，编码能力需另行测试。

新开对话，附上带时间戳的 GPX，输入「使用 hike-3d-map 生成 3D 徒步地图」。首次生成需要联网获取该区域地形和地物。打开成品请使用支持 WebGL 的浏览器。
