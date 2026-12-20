# 第 14 轮 · UI 全盘审查清单

> 用户指令：滑块离散点是首当其冲；随后指出「又用了老版本涟漪」「滑块按压
> 只需竖柄缩小、周边不该有涟漪」「能不能一次性全部审查完」。
> 本文件是**当前口径**；第 12/13 轮正文保留在 `VERIFY.md`，不静默改写。

---

## 0. 结论

**三处都是同一类错误：把「可选能力」或「旧口径」当成现行默认。**

| 项 | 错在哪 | 真值来源 |
|---|---|---|
| 滑块整排离散点 | 把 `BaseSlider.drawTicks()` 的可选能力当默认 | `slider/styles.xml`：`tickRadiusActive/Inactive=@null` |
| 老版涟漪 | 用了 `.ripple-ink` span 圆形扩散（旧版 Web ripple 简化复刻） | 官方 material-web `ripple.css`（实验田 archives 内同款） |
| 滑块周边涟漪 | 补了 `.sl-halo`/`.sl-ink`，还是老版那套 | 官方 `haloColor=#00FFFFFF`，M3 滑块无触点涟漪 |

本轮**不是只改被指出的三处**，而是把全项目所有「涟漪 / 按压反馈 / 刻度 / 状态层」
落点列成一张表逐个裁决，见 §2。

---

## 1. 版本裁决（带真源）

### 1.1 滑块刻度
- `slider/res/values/styles.xml` `Widget.Material3.Slider`：
  `tickRadiusActive=@null`、`tickRadiusInactive=@null` → **官方 M3 滑块无整排刻度**。
- `Base.Widget.MaterialComponents.Slider`（M2 legacy）才有
  `tickRadiusActive=@dimen/mtrl_slider_tick_radius`（1dp），且 legacy 的
  `trackStopIndicatorSize=0dp`。
- `BaseSlider.java` `maybeDrawStopIndicator()`：仅当 `value < valueTo` 时，
  在**轨道末端**画 1 个 4dp 点；`drawStopIndicator()` 再按
  `calculateThumbTrackGapSize + thumbWidth/2` = 6+2 = **8dp** 跳过与 thumb 重叠。
- 第 12 轮按 `step` 自造了 23 个离散点（`(max-min)/step+1`），属「能力当默认」。

### 1.2 涟漪新旧版
**新版（本轮采用）** = 官方 material-web `ripple.css` + `ripple.js` 的 `setupRipple()`，
来自 `md3e-try/archives/aosp-ripple-port-web-src.zip` 内
`public/official-md-ripple/pkg/ripple/internal/`（Copyright 2026 Google LLC, Apache-2.0）：

| 项 | 精确值 |
|---|---|
| 属性 | `@property` 注册 `--ripple-scale` / `--ripple-hover-opacity` / `--ripple-press-opacity` / `--ripple-x` / `--ripple-y`，均 `<percentage>`、`inherits:false` |
| 形态 | 双层 `radial-gradient`：hover 匀层 + 触点 `circle at var(--ripple-x) var(--ripple-y)` 层，`transparent calc(var(--ripple-scale) * 1.35)` 收边 |
| hover | `--ripple-hover-opacity: 8%`，过渡 15ms linear |
| press | `--ripple-press-opacity: 10%`，过渡 `--ripple-press-opacity 100ms linear` |
| press 动画 | `ripple-press forwards 450ms cubic-bezier(0.2,0,0,1)`，`--ripple-scale` 20%→100% |
| release | `ripple-release 375ms linear` |
| 触点 | `setupRipple()` 把 `pointerdown` 坐标写入 `--ripple-x/y` 百分比；键盘触发（`click detail===0`）沿用中心 50%/50% |
| 短点击 | `MINIMUM_PRESS_MS = 225` |

**老版（本轮删除）** = `.ripple-ink` 绝对定位圆形 span + `transform: scale()` +
`@keyframes ripple-out 520ms`，无界扩散、不吃触点百分比、不区分 hover/press 状态层。

**范围裁剪（如实标注）**：实验田 `AospRippleSurface` / `RippleEngine.ts` 是
AOSP 17 framework/systemui 双模式 **WebGL2 星斑着色器**引擎（ENTER 450 /
EXIT 375 / noise 7000、sparkle/distortion uniform、40×40 约束状态层）。
GapBell 是零构建原生 ES Module、无引擎依赖、无 rAF 循环，按范围裁剪取
**同源官方 CSS 状态层**口径，不冒充逐帧着色器精确值，也不触碰形状库/加载器禁令。

### 1.3 滑块按压
- 官方 `Widget.Material3.Slider`：`haloColor=#00FFFFFF`（**无 halo**）、
  `thumbElevation=0dp`、无触点涟漪 API。
- 实验田 `AospExpressiveSwitch` 也明确「撤掉按整条开关生成无界涟漪光晕」。
- 用户裁决：**按一下竖柄只需有一个缩小**。本轮 `scaleY(0.88)`，
  第 12 轮的 `scaleY(1.06)/(1.10)` 放大与 `.sl-halo`/`.sl-ink` 全部删除。

---

## 2. 全盘落点审查表（本轮逐个裁决）

| # | 落点 | 第 12 轮状态 | 第 14 轮裁决 |
|---|---|---|---|
| 1 | `index.html` 22 处 `.ripple` 类 | 老版 span 扩散 | 保留类名，换新版状态层 CSS |
| 2 | `js/main.js` `spawnRipple()` | 生成 `.ripple-ink` span | 删，换 `activateRipple()` + `RIPPLE_PRESS_MS=225` |
| 3 | `.switch-track` 涟漪 | `overflow:hidden` 裁剪 span | 挂 `.ripple`，状态层由 52×32 圆角裁剪 |
| 4 | `.switch-track` / checked / `.preset-tab:hover` / `.preset-tab.is-active` / `.icon-btn:hover` 的 `background` 简写 | 会清掉 `background-image` | 全改 `background-color`，状态层不丢 |
| 5 | CSS 里重复的旧涟漪段 | **两份** `.ripple-ink` 定义 | 全部删除，涟漪段落唯一 |
| 6 | `.sl-halo` / `.sl-ink` / `@keyframes sl-ink-out` | 滑块周边涟漪 | 整体删除 |
| 7 | `.slider-shell.is-pressed .sl-thumb` | `scaleY(1.06)` 放大 | `scaleY(0.88)` 缩小 |
| 8 | `mountSliders()` 的 `pointerdown` | 创建 96px 墨迹 span | 只 `classList.add('is-pressed')` |
| 9 | `.sl-ticks` 容器 + `paintSlider()` 的 23 个 `<circle>` | 自造离散点 | 容器/生成逻辑/CSS 全删 |
| 10 | `paintSlider()` 的 stop indicator | 末端 4dp 点 | 保留（真源唯一刻度语义） |
| 11 | 活动轨/非活动轨 6dp 断口、2dp 内圆角、16dp 侧边距 | 已按真源 | 不变 |
| 12 | 4×44dp 竖柄几何 | 已按真源 | 不变 |
| 13 | Switch 可见圆 16/24/28dp、勾叉单条 path | 已按真源 | 不变 |
| 14 | 折角 snackbar、暗场扁平、M3 令牌双套 | 已按纪律 | 不变 |
| 15 | `prefers-reduced-motion` | 有 `.sl-halo/.sl-ink` 兜底 | 改为 `.ripple` 关动画 + `.sl-thumb` 关过渡 |
| 16 | 状态机 / Worker / 音频 / 统计 / 外联 CDN / CI / APK | 与本次无关 | 全量复跑，无回归 |

**计数**：22 个 `.ripple` 元素、5 个 `@property`、2 个 keyframes、
1 个 stop indicator、0 个离散点、0 个涟漪 span、0 个 halo/ink。

---

## 3. 防再犯（固化成断言，不只靠肉眼）

- `scripts/verify.mjs`：新增 `RIPPLE_TRUTH` 常量，把官方 8% / 10% /
  100ms / 450ms / 375ms / 225ms 逐个断言；再断言老版 `.ripple-ink {`、
  `@keyframes ripple-out`、`.sl-halo {`、`.sl-ink {`、`spawnRipple`、
  `scaleY(1.06)` / `scaleY(1.10)` **全部为零**；并断言 `.ripple` 规则内
  无 `background` 简写（避免状态层被清掉）。
- `scripts/browser-verify.mjs`：改为量真实状态层——`is-press` 类、
  `animationName === ripple-press`、触点 `--ripple-x/y` 不等于 50%、
  `background-image` 含 `radial-gradient`、225ms 后移除 `is-press`、
  老版 span 全树为 0；滑块专项量 `matrix(1,0,0,~0.88,0,0)`、
  周边涟漪 0、离散点 0、末端 stop 恰 1 个。
- 精确数值仍由静态自检从真源派生，浏览器不做时序敏感断言
  （100ms linear 过渡在 40ms 采样点必然落在 0~10% 之间）。

---

## 4. 全量验证

```
静态 248 · 状态机 30 · 循环噪声 110 · 频谱 36 · 站点版本化 24
真 Chrome 97（源码服务 stub） / 99（装配站点、真实外联）
Pages CI #9 · APK Debug CI #14
```

截图自查：设置弹窗全景、滑块放大、开关两态放大、按压态，
均先生成放大图再逐张 read 后交付。

---

## 5. 如实留口

- 涟漪是**官方 CSS 状态层口径**，不是实验田 WebGL2 framework/systemui
  着色器引擎的逐帧复刻；`hsl(from ...)` 相对颜色语法由 Chrome 153 实测支持。
- 开关的 40×40 约束状态层（实验田 AospExpressiveSwitch 的形态）未移植；
  本工具用 52×32 轨道圆角裁剪，属范围裁剪。
- Slider 的 DOM 视图仍是 Web 近似（未做 label/tooltip、五种 expressive 变体）。
- 沙盒出口对 `github.io` 整域 403，线上观感以 Pages CI 全绿 +
  装配站点真浏览器逐项验证为依据。
