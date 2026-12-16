# 3D 徒步纪行 · hike-3d-map v2

把 GPX 轨迹、沿途照片和视频做成一张可以重走的 3D 地图。给像素小人穿上你当天的衣服，跟着它过桥、踏石、回看溪边拍下的那一刻。

**[下载 Skill](https://github.com/yuyuan13/hike-3d-map/archive/refs/heads/main.zip)**　·　[复制安装提示词](#install)　·　[生成第一张地图](#create)

![杭州九溪，背着登山包的像素小人走过秋叶纷飞的溪上石桥](docs/preview/jiuxi-bridge.jpg)

## 杭州九溪 · 重走 11.19 公里

这趟徒步用了 **3 小时 57 分 56 秒**。在全景里看清山谷和路线，拖动底部海拔曲线，就能回到某一段上坡或溪边的停留点。

| 从全景出发 | 跟随小人，点开实拍 |
| --- | --- |
| ![九溪徒步全景，路线、地形与海拔时间轴](docs/preview/jiuxi-map.jpg) | ![跟随视角下的秋林与溪边照片明信片](docs/preview/jiuxi-memory.jpg) |

### 同一处瀑布，两种视角

走到九溪烟树，打开「近景」里的「实拍对照」。右边是沿途拍下的水帘，左边是像素小人站在瀑布前的立体场景。

![林间飞瀑近景与九溪实拍照片同屏对照](docs/preview/jiuxi-falls.jpg)

<details>
<summary>再往前走，看看九溪十八涧的踏石过溪</summary>

![像素小人踏过溪石，秋叶飘落在水面](docs/preview/jiuxi-stream.jpg)

</details>

> 截图来自九溪定制工程的实际运行画面。近景是艺术示意，生成效果取决于路线、公开地物数据和实拍素材。下载包包含技能和展示截图。九溪工程、原始轨迹和个人相册未公开。

[技能入口](SKILL.md) · [安装说明](references/install.md) · [生成与验证](references/build.md)

<a id="install"></a>

## 1. 通过链接安装

将下面这句话发给支持安装技能的助手。

```text
请从 https://github.com/yuyuan13/hike-3d-map 下载并安装 hike-3d-map 到你使用的个人技能目录。按 references/install.md 配置环境并运行 scripts/check_env.py，告诉我检查结果。
```

也可以[下载 ZIP](https://github.com/yuyuan13/hike-3d-map/archive/refs/heads/main.zip)，将解压出的 `hike-3d-map-main` 改名为 `hike-3d-map`，放入客户端的技能目录。生成地图需要能运行 Python、读写本地文件，并在首次获取地形时联网。详见[安装说明](references/install.md)。

<a id="create"></a>

## 2. 生成第一张地图

在新对话中附上一次徒步的 GPX。可以再加沿途照片、视频和单独的穿搭参考照。尽量保留原始定位和拍摄时间。

```text
使用 hike-3d-map 把这次徒步做成可交互的 3D 地图。按穿搭照定制像素小人，把实拍影像标在沿途，在有依据的地点添加跟随近景。检查回放和影像预览，告诉我哪些照片未能定位，并打开成品。
```

## 3. 浏览与分享

用支持 WebGL 的浏览器打开输出目录中的 `index.html`。可切换全景与跟随视角，查看步速、停留点和沿途影像。桥、瀑布、石板路、涉水点和茶园近景是立体示意，是否出现取决于当地数据和实拍素材。

首次生成新地区需要联网获取公开高程和 OpenStreetMap 地物数据。生成脚本会请求路线附近的地图范围和图块。分享成品前请检查轨迹、人物与媒体位置元数据，复制时保留整个输出目录。

随附的 Three.js、D3 Array 和 D3 Geo 许可见 [assets](assets) 目录。
