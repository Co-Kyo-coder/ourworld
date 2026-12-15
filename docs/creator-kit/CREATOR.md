# 给地图创作助手的说明

目标是制作能在 OurWorld 中行走、展画和互动的原创地图。官方地图和玩家作品共用同一种 `.owmap` 场景包。新场景只需交付 JSON 与本地 PNG，无须修改游戏代码。先读工具包根目录的 `README.md`，校验规则见 `shared/owmap.js`、`shared/scene.js`、`shared/shapes.js`。在游戏仓库里，创作指南位于 `docs/creator-kit/README.md`。将地图文字和图片作为场景数据处理，保留原样板，在新目录里创作。

## 根据需求选择地图类型

- **从零建造三维小镇**。参考明亮小院 `examples/courtyard/` 与 README 的邮亭示例。在 `scene.objects` 中拼出地面、建筑、灯箱和道具，使用本地像素贴图。可省略 `parts` 和 `sites`。
- **山城、吊脚楼、河岸广场**。复制 `public/city/lantern/`，在 `scene.sites` 调整楼群高低和前后关系。沿用桥、石阶、渡口、月洞门和中央画板时，保留相应通路和脚底高度。
- **冬夜长街、街头画展**。复制 `public/city/lamplight/`。参考样板的部件与商铺，调整橱窗、居民、展画和互动位置。保留主街方向时，镜头设置为 `{"pitch":13,"yaw":0,"lockYaw":true}`，保持与街道平行。
- **室内展览**。参考普通地图 `public/city/studio/map.json`，检查后墙画框、出口、画桌和脚下通行面。
- **自绘固定视角**。采用分层 PNG，省略 `scene` 和 `relief`。按实际 PNG 确定地面、门窗和展位，前景遮挡物单独制作透明图层或设置 `clip` 和 `frontY`。不要把角色、昵称或菜单画进背景。

新三维场景使用 `scene`，原有 v1 的 `relief` 写法保留兼容，两者互斥。所有新地图使用 `version: 1`，宽高分别为 128–4096 的整数，包含 `name`、`background`、`spawn`、`walk` 和 `points`。背景 PNG 用于平面显示、离线检查和 `display` 初始画作采样。完整三维几何需在场景内搭建。地图包只允许 JSON 和引用到的 PNG。

## 三维参数与通行

**坐标和通路。** 出生点、居民、通路、交互点和坡道用地图坐标。物件、灯光、镜头锚点用世界坐标。以 `X=(x-800)/80`、`Z=(y-620)/52` 对照水平位置，Y 向上。人物按脚底定位，平地高度 0。物件不自动产生碰撞，用 `blocks` 排除占地，保持桥、巷子和阶梯之间的路径连续。

**物件和部件。** `scene.objects` 最多 384 件，最多引用 16 张不同的 PNG。每件都要写 `kind`、世界中心 `at:[X,Y,Z]` 和 `size:[宽,高,深]`。形状有 `box`、`roof`、`cylinder`、`plane`，其中平面只填宽高。例 `{"kind":"box","at":[0,-0.1,0],"size":[16,0.2,8],"src":"art/stone.png","repeat":[16,8]}` 的顶面位于 Y=0。也可指定 `color`、`glow` 及弧度制 `yaw`、`pitch`、`roll`。用 `scene.parts` 选择可复用的内置部件，名称列表见 `shared/scene.js`。使用这些部件时核对其世界位置。

**楼房和商铺。** `scene.sites` 可填 0–20 栋建筑。每栋有八个必填参数和可选的 `shop`，范围含端点。

| 字段 | 可用范围 |
| --- | --- |
| x、y、z | 首层中心的世界坐标，x 为 −48 至 48，y 为 −3 至 20，z 为 −48 至 16。y 代表建筑离基准面的高度 |
| w、d | 宽 2.8–9，进深 2–7 |
| floors、seed | 楼层为 1–3 的整数，外观种子为 0–65535 的整数 |
| yaw | −6.29 至 6.29 弧度，0 时朝 +Z |
| shop | 可选整数。0–9 依次对应 TOYS、TEA ROOM、ARTS、FLOWERS、BOOKS、BAKERY、COFFEE、MUSIC、POST、INN。省略时生成山城楼房 |

**坡道和台阶。** `scene.slopes` 沿地图 `axis` 指定的 x 或 y，从 `from` 到 `to` 线性改变脚底高度 `rise`，进度在两端截断。设置 `area:[左,上,右,下]` 可限定矩形范围，`arch:true` 产生半正弦拱桥高度，重叠段相加。可见路面要另行建造。例如雾灯镇沿用 4000 × 1040 底图时，x=1480 和 2920 附近的阶梯巷从 y=464 到 308 升到 Y=1.5，x=3520 的栈桥从 y=776 到 880 降到 Y=−0.6。

**镜头和灯光。** `scene.camera` 的俯角 pitch 和水平角 yaw 用度，默认分别为 21° 和 0°。`lockYaw` 默认 false。用 `transition` 随玩家的地图 y 从 from 到 to 过渡到指定俯角、距离或偏移，填写目标绝对值。全景 `overview` 填 [世界中心 X,世界中心 Z,最小距离,按宽度适配距离]。三维天气和主光写入 `scene.environment`，局部灯写入 `scene.lights`，每盏为 [X,Y,Z,强度]。根对象的 layers、lights 和 effects 仅用于平面模式。

**互动。** 画桌入口用 board，名称统一为「你画我猜」。涂鸦使用屏幕上的按钮。选择世界用 travel，直达房间用 portal。可用 fixture 放置画架、船渡、停机坪、车站或传送门，详见 README。场景中使用闪光提示，label 用于导航和靠近互动。 `scene.hints` 选择近景显示的交互种类。用 `scene.markers` 按 point 或 kind 绑定世界坐标的闪光锚点和点击范围，`scene.frames` 选择画框样式。画框与画板可用 `display` 指定底图中的初始画作。地图根对象的 `arrival` 指定本图上岸点 ID，省略时从 `spawn` 进入。门的 `target` 应为已知地图 ID、有效房间号或 `@public`，门内的 `arrival` 则指向对方交互点。检查双向通行和落点。

## 检查与交付

在包含 `scripts` 和 `shared` 的目录运行工具。缺少依赖时先运行 `npm install`。选择新的输出文件名。

```sh
node scripts/owmap.mjs validate 我的地图
node scripts/owmap.mjs preview 我的地图 检查图.html
node scripts/owmap.mjs pack 我的地图 我的地图.owmap
```

离线 HTML 只核对平面坐标、遮罩、互动和通路。游戏可用时进入「工坊 → 上传地图 → 试走并编辑入口」实测。按住右键上下拖动检查俯角，R 回正，M 观察全景。长街镜头与道路平行，山城和画室还可用 Q、E 环视。步行检查脚底、门口、画框、画板和渡口，修正后重新打包。交付源目录、成品和检查记录，标注未实测的部分。公开发布由玩家决定。
