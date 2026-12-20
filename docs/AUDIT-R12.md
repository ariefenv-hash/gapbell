# 第 12 轮 · 全盘审查与「反复返工」根因报告

> 用户要求：一次改好，别再返工；顺带总结为什么这类问题会多次出现。
> 定稿 2026-12-20。本文件是**当前口径**，历史轮次正文保留在 `VERIFY.md` 不静默改写。

---

## 0. 结论先行

**没有抄错版本。** 用的就是 MDC-Android **1.14.0**（Material 3 Expressive 那一版），
`16dp 轨道 / 4×44dp 手柄 / 4dp stop` 这些数字来自 `slider/res/values/tokens.xml`
的 `m3_comp_slider_*`，`52×32dp 轨道 / 32dp thumb` 来自 `materialswitch/tokens.xml`
与 `dimens.xml`，都是最新版真值。

**真正错的是「真源链没闭合」**：只读了 `tokens.xml` 就动手，没读 `styles.xml`、
`dimens.xml`、`strings.xml`（pathData）、`drawable/*.xml` 和 `BaseSlider.java` 消费点，
于是把「drawable 盒子尺寸」当成「可见圆直径」、把「末端 stop indicator」脑补成
「整条轨道 10% 等距点阵」，还漏了 6dp 断口、2dp 内圆角、16dp 侧边距。

四条返工（拉伸手柄 → 默认滑块 → 断笔 → 顶满边缘）**不是四个独立 bug，是同一个根因
在不同参数上依次暴露**。每次只修被指出的那一处，相邻参数没同步，下一轮必然又露出来。

---

## 1. 版本裁决（带真源）

| 项 | 真源 | 值 |
|---|---|---|
| 版本 | `material-components-android` tag `1.14.0` | 当前 M3E 发布线 |
| Switch | `materialswitch/res/values/tokens.xml` | track 52×32dp / Corner.Full |
| Switch | `materialswitch/res/values/dimens.xml` | thumb **drawable** 32dp、icon 16dp |
| Switch | `materialswitch/res/values/strings.xml` | checked `A12,12` → **可见圆 24dp**；unchecked `A8,8` → **16dp**；pressed `A14,14` → 28dp |
| Switch | `materialswitch/res/drawable/mtrl_switch_thumb.xml` | `animated-selector`，viewport 32×32 |
| Slider | `slider/res/values/styles.xml` | `Widget.Material3.Slider`（parent `Widget.MaterialComponents.Slider`）与 `Widget.Material3Expressive.Slider.Xsmall~Xlarge` |
| Slider | 同上 style item | trackHeight 16dp / thumbWidth 4dp / thumbHeight 44dp / thumbTrackGapSize 6dp / trackInsideCornerSize 2dp / trackStopIndicatorSize 4dp / **haloColor `#00FFFFFF`** |
| Slider | `slider/res/values/dimens.xml` | `mtrl_slider_track_side_padding=16dp`、widget 48dp |
| Slider | `BaseSlider.java` | `maybeDrawStopIndicator()` 只在**末端**画一个点；`drawTicks()` 按 step 坐标画且 `isOverlappingThumb()` 跳过 ±(gap+thumbWidth/2)=±8dp；`drawInactiveTracks()` 在 thumb 两侧各留 6dp 断口 |

真源副本落 `docs/reference/mdc-1.14.0/`（10 份 XML + `BaseSlider-excerpt.txt`），
静态自检从这些副本**解析出期望值**再回查 CSS/JS，不再自检「我写下的值」。

---

## 2. 真源链缺口 → 造成的显示问题

| 漏读 | 脑补/误读 | 用户看到的 |
|---|---|---|
| `strings.xml` 的 `A12,12` / `A8,8` | 把 `mtrl_switch_thumb_size=32dp` 当可见圆直径 | checked 态圆塞满 32dp 轨道，「几乎把边缘顶满」 |
| `slider/styles.xml` 的 `thumbTrackGapSize=6dp`、`trackInsideCornerSize=2dp` | 连续渐变轨道，手柄像一根插在轨道上的针 | 滑块「什么鬼」 |
| `BaseSlider.maybeDrawStopIndicator()` | 自造 `10% 16px repeat-x` 点阵 | 一整排与 step 无关的圆点 |
| `slider/dimens.xml` 的 16dp 侧边距、`BaseSlider.drawTicks()` | 轨道贴边、tick 不跳过 thumb | 点阵与手柄重叠、构图不对 |
| 之前：`m3_comp_switch_*_icon_color` 两组 token | 两个伪元素矩形各自 `rotate` | 勾中间断笔 |

**共同模式**：拿到一个正确的官方数字，脱离它的消费点去解释，再用「看着不够像」补一层自造实现。

---

## 3. 为什么反复返工（5 条根因，逐条配实证）

### 3.1 断言是自引用的
第 10/11 轮的静态断言写的是 `css.includes('width: 32px; height: 32px')`、
`css.includes('width: 4px; height: 44px')` —— **验证的是「我写下了什么」，
不是「真源要求什么」**。规格从一开始就抄错，CI 照样全绿 11 步 success。
→ 本轮改为从 `docs/reference/mdc-1.14.0/*.xml` 解析 `A12,12`/`16dp`/`6dp`
等再回查 CSS 的 scale 数值与几何常量。

### 3.2 只查「改动的几行」，不查被改动板块的完整真源链
纪律写着「提改动时对被改动板块请直接全量核查」，执行时却只核了改过的 CSS 块。
`tokens.xml` 看了，`styles.xml` / `strings.xml` / `BaseSlider.java` 一次都没拉，
直到本轮才补齐。→ 组件改动必须把该组件的 values/drawable/Java 消费点一次拉齐。

### 3.3 自查用错倍率、看错对象
第 10 轮宣称「放大看：勾叉都在」，实际 `read` 的是 **52×33 的缩略图**；
断笔就在图上没看出来。→ 本轮强制生成 **10 倍放大**裁切并逐张 read 后才交付。

### 3.4 每次只修被指出的单点，相邻参数不同步
- 第 10 轮：修拉伸 → 手柄仍 32/24px（两态都大 8px）、勾是断笔、滑块是自造点阵
- 第 11 轮：修断笔 → 只换 SVG，尺寸/点阵/断口全没动
- 第 12 轮：才把整条几何链一次对齐
→ 「改一个组件」= 该组件的**全部几何、状态、图标、事件**一起核，不能按用户指出的那一条打补丁。

### 3.5 视觉验证靠 CSS 文本，不靠渲染结果
浏览器脚本用 `document.styleSheets` 读规则文本来「验证」滑块，
即使渲染出来是错的（点阵、无断口）也全绿。
→ 本轮改为量真实 DOM `getBoundingClientRect()`、解析 `DOMMatrix` 的 scale、
数 `circle` 元素、检查 `border-radius` 计算值、用 `Path2D` 描边做像素连通性分析。

---

## 4. 全盘审查清单（本轮实际跑过）

- **状态机** `scheduler.js`：`Date.now()` 差值、暂停冻结 `frozenPhaseMs`/`frozenDelayMs`、
  末尾保护 45s/30s 缓冲、后台对齐不补放旧响铃、3 预设 —— 数值测试 30 项全绿
- **Worker** `timer-worker.js`：200ms tick、无降频累加
- **音频** `audio.js`：三通道噪声模型、循环 crossfade、Ducking 0.35/0.8s/1.2s、
  提示音节点清理、程序化混响 IR —— 循环 110 项 + 频谱 36 项全绿
- **视觉** `vfx.js` / `custom.css`：M3 令牌双套、状态层 0.08/0.12/0.12、
  折角 snackbar、暗场完全不透明、reduced-motion、无 rAF/无限迭代动画
- **统计** `stats.js`：localStorage 键、Chart.js 两图、6 秒回神盲打
- **胶水** `main.js`：title、隐藏随机倒计时、快捷键、预览、Wake Lock、通知、
  Capacitor 插件探测、预测式返回桥
- **零消费检查**：全树大写常量/导出扫描，清掉 `TIMBRE_LIST`、
  `ORB_CIRCUMFERENCE` 两个定义了没消费的导出，并把该检查固化成断言
- **TODO / 外链 / 凭据**：0 处 TODO、无新增外联、无明文凭据
- **工程**：`deploy-pages.yml` / `build-apk.yml` 步骤、Capacitor 壳、APK 资产入包
- **真源副本**：10 份 XML + `BaseSlider` 摘录，与上游逐文件哈希可复核
- **截图自查**：设置弹窗全景 + 开关两态 10 倍放大，逐张 read 后才交付

---

## 5. 本轮修复清单

1. **Switch 可见圆**：32px drawable 盒子 + `scale(.5)` unchecked=16dp、
   `scale(.75)` checked=24dp、`scale(.875)` pressed=28dp；`translateX(20px)` 后
   可见圆右缘距轨道右缘 4dp，不再顶满
2. **Slider 重建**：原生 range 作透明交互层（保留键盘/a11y/触摸命中），
   DOM 视图按真源画 16dp 厚轨、**6dp 双侧断口**、外侧全圆角/内侧 2dp、
   4×44dp 手柄、16dp 侧边距、**按 step 推导的 tick**（跳过 thumb ±8dp）、
   **仅末端一个 4dp stop indicator**
3. **触控涟漪**：全控件 `.ripple` 覆盖（预设 tab / 图标按钮 / 分段按钮 /
   混音抽屉头 / 开关行 / 小按钮）；开关墨迹裁剪在 52×32 轨道内；
   滑块补触点 `.sl-ink` + 按压 `.sl-halo`。**如实标注**：官方
   `haloColor=#00FFFFFF` 无 halo，这是按用户明确要求补的 Web 侧反馈层，
   不冒充 M3E 精确值
4. **白噪音仿真**：雨声=带限雨幕+0.08Hz 风调制+泊松雨滴阻尼共振（1.2~3.2kHz）；
   粉噪=Paul Kellet 精确系数 -3dB/oct + 0.05Hz 水下涌动；
   棕噪=漏积分 -6dB/oct + DC 阻断 + 稀疏壁炉噼啪；循环 crossfade 保留
5. **提示音仿真**：颂钵近频模态拍频 + 慢起振 + 高泛音更快衰减；
   木鱼短腔体共振 + 900Hz 瞬态；水滴**物理上扬 chirp**（之前整体下滑是反的）
   + 3.2kHz 飞溅；程序化房间脉冲响应混响（零外部文件）
6. **测试与纪律**：新增频谱验证、真源派生断言、真实 DOM 几何断言、
   涟漪专项、零消费导出断言；Pages CI 接入频谱步骤

---

## 6. 新纪律（并入既有全量核查）

1. **真源链闭合**：改一个组件前，把该组件的 `values/*.xml`（含 strings 里的
   pathData）、`drawable/*.xml`、对应 Java 消费点**一次拉齐**再动手。
2. **断言不得自引用**：期望值必须从真源副本解析得到；禁止只断言
   「CSS 里出现了我写的那个数字」。
3. **视觉验证以渲染结果为准**：量 bounding rect / computed matrix / 元素数量 /
   像素连通性，不靠读 CSS 规则文本。
4. **交付前自查放大图**：≥10 倍裁切、逐张 read，禁止把缩略图称「放大看」。
5. **改一个组件 = 核它的全部**：几何、两态、图标、按压态、事件、相邻参数
   一起核，不打单点补丁。

---

## 7. 如实留口

- Slider 的「原生 range 透明层 + DOM 视图」是 **Web 近似**：
  轨道分段、tick、stop 的几何与真源逐值对齐，但 `trackIconSize` 图标、
  label/tooltip、M3E 五种 expressive 变体与中心化/多 thumb 场景未实现
  （本应用只有单 thumb 连续/离散滑块）。
- 触控 halo 是用户明确要求的补强，官方 `Widget.Material3.Slider` 的
  `haloColor` 为透明；不声称逐值精确。
- 程序化混响是听觉近似，不是真实房间卷积测量；`wet=0.16` 为经验值。
- 真源副本是按需取的文件级副本，不是整仓 clone；`BaseSlider.java` 只留
  关键行摘录（完整 159938 B 未入仓）。
- 本沙盒出口对 `github.io` 整域 403，线上观感以 Pages 部署树逐位一致 +
  CI 全绿为依据；真机音频听感、Wake Lock / 通知授权弹窗仍需设备侧复核。
