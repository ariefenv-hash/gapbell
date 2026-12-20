# GapBell · 间隔铃

**随机提示音专注法（Gap Effect / 神经重放微休息）** 的禅意极简单页工具。
零构建、原生 ES Module；PC 与移动端自适应。

> 90/20 超昼夜节律 + 随机 3~5 分钟触发 10 秒闭眼微休息 + 可变间隔强化。
> 防焦虑设计：专注时**不显示**距离下一次随机响铃还剩几秒，只显示主倒计时与已完成的微休息圆点。

## 目录结构（严格按需求）

```
index.html              极简护眼深色主界面
css/custom.css          磨砂玻璃 / M3E 滑块与开关 / 扁平暗场 / 等宽数字 / reduced-motion
js/main.js              胶水层：title / 隐藏倒计时 / 快捷键 / 预览 / Wake Lock / 通知
js/scheduler.js         状态机 + 随机调度器（Date.now() 绝对时间戳差值）
js/timer-worker.js      独立 Worker，每 200ms 心跳
js/audio.js             纯 Web Audio：双提示音盲辨 / 3 音色 / 无缝循环白噪音 / Ducking
js/vfx.js               GSAP 呼吸光环 / 暗场进度光球 / 状态弹性过渡
js/stats.js             localStorage + Chart.js + 回神盲打
```

## 外联资源

`index.html` 按要求引入 Tailwind v4 Play CDN、GSAP 3.13.0、Lucide、Chart.js、
Google Fonts（Inter / JetBrains Mono / Noto Sans SC）。

**关键取舍**：核心布局与视觉全由 `custom.css` 承担，Tailwind 只作工具类增强；
GSAP / Chart.js / Lucide 都写了降级路径（WAAPI / 纯文本 / 文字兜底）。
所以 CDN 不可达时页面仍可用，不会白屏 —— 这是「零构建 + 外联」组合的必要条件。

## 与实验田组件的对接（不滥用）

对齐 `md3e-try` 的 `--md-sys-color-*` 角色、状态层 `0.08/0.12/0.12`、
M3E 大圆角四档、`springPresets` 的 k=200 ζ=0.6 近似、AospRippleSurface 的 CSS 版、
以及 R53 考证过的**折角 snackbar**（用于「回神盲打」6 秒小条）。

**组件回源 MDC-Android 1.14.0**：
Switch 用 `materialswitch/tokens.xml` 的 52×32dp track、`mtrl_switch_thumb_size=32dp`
与 `mtrl_switch_thumb_icon_size=16dp`，手柄只做等比 `scale` 不拉伸，
未选中 × / 选中 ✓ 两态图标齐全，勾用内联 SVG 的**单条连续 path**（两段共享拐点），
不是两个各自 `rotate` 的伪元素矩形 —— 后者端点接不上会出现断笔；Slider 用 `slider/tokens.xml` 的
`inactive_track_height=16dp`、`active_handle 4×44dp`、`stop_indicator_size=4dp`，
是粗轨细竖条而非原生换皮。stop 点阵与 6dp leading space 属**Web 近似**，未冒充逐值精确。
整体扁平化：光球无径向渐变高光、无发光 `box-shadow`，暗场完全不透明。

**严格遵守实验田根目录 `形状库与加载器滥用禁令.md`**：
不引入 35 形状库、不铺背景拼贴、不给形状绑语义、不加载 `M3LoadingIndicator`
与 7 形逐帧 Morph。呼吸光环是状态机驱动的持续氛围动画，不是加载器；
进度光球由 `MICRO_BREAK` 状态触发，不是装饰性形变。关卡秒开，无需任何加载组件。

## 状态机与调度

`IDLE | FOCUS | MICRO_BREAK | LONG_BREAK | PAUSED`。

- 剩余时间 = `phaseEndsAt - Date.now()`，**绝不** `seconds--` 累加；
- 暂停冻结 `frozenPhaseMs` 与 `frozenDelayMs`，恢复按 `now + frozen` 续接；
- `nextDelay = minInterval + Math.random()*(maxInterval - minInterval)`；
- **末尾保护**：主计时剩余 `<=45s`，或不足以容纳 `delay + microBreak + 30s` 缓冲时，
  跳过最后一次微休息（防止刚闭眼主闹钟就响）；
- 后台被降频时，`tick()` 一次性对齐边界但**不补放旧响铃**（10 秒从恢复时刻重算）。

预设：入门 30/5–8/10s/5min、经典心流 50/3–5/10s/10min、90/20 90/3–5/10s/20min。
自定义滑块校验 `min <= max` 且 `min >= 60s`。

## 音频

`Web Audio API` 纯合成，零外部音频文件（无 404 风险）。首次交互解锁 `AudioContext`。
闭眼音温润低沉带向下泛音衰减，睁眼音清脆轻快带微上扬双音，整轮结束是明亮三和弦钟声。
三套音色物理化：颂钵近频模态拍频与泛音分层衰减、木鱼短腔体共振、水滴上扬 chirp；
程序化房间脉冲响应混响（零外部文件）。设置面板可试听。

三通道按声学仿真建模：雨幕+风调制+泊松雨滴阻尼共振、Paul Kellet 粉噪 -3dB/oct
+ 水下涌动、棕噪漏积分 -6dB/oct + DC 阻断 + 壁炉噼啪；由
`verify-audio-spectrum.mjs` 用 FFT/Welch 核验斜率。各自独立音量 + 主静音；
循环用 50ms **crossfade** 把头部渐变回波形，使 `out[0]` 是 `out[len-1]` 的下一帧，
不再是「首尾各自淡到 0」造成的每 4 秒一次音量凹陷与滤波器状态跳变
（`generateLoopNoise()` 纯函数，由 `scripts/verify-audio-loop.mjs` 数值核验）；
微休息时 0.8s 平滑淡出至当前音量 35%，结束 1.2s 回升（可开关）。
所有渐变统一用 `linearRampToValueAtTime` / `exponentialRampToValueAtTime` 防咔哒声，
进入 FOCUS 与重置时 `cleanupCues()` 淡出仍在响的提示音，不硬切、不泄漏节点。

## 快捷键与预览

`Space` 开始/暂停 · `Esc` 退出弹窗 · `M` 静音 · `1` 刚才在心流 · `2` 刚才走神了。
显眼的【体验一次 10s 微休息】按钮可立刻跑完整套效果（双提示音 + 暗场光球 + 闪避），
用独立预览流程实现，**不碰状态机时间戳**；运行中会先暂停本轮、结束后无缝 resume。

移动端尝试 Wake Lock API（仅专注时）+ 可选 Notification API。
在 Capacitor 壳里通过 `window.Capacitor.Plugins` 探测
`ForegroundWake` / `AudioFocus` / `SystemInsets` / `BackPassthrough` / `PredictiveBack`，
浏览器里自动降级，业务代码无平台分支。

## Pages 与 CI

- **在线页**：https://ariefenv-hash.github.io/gapbell/ （Pages 已发布）
- `.github/workflows/deploy-pages.yml`：把 `index.html + css/ + js/` 收进 `_site`，
  用 `actions/deploy-pages` 部署；站点内容是最小静态集，不含工程文件。
- `.github/workflows/build-apk.yml`：CI 内生成 `www/`、`cap add android`、
  接通用混合插件、`cap sync`、Gradle `assembleDebug`，上传 **APK Debug** artifact。
  壳由 CI 动态生成，仓库不含 `android/` 与 `www/`（已 gitignore）。
  CI 使用 JDK 21；构建失败时会把 Gradle 日志回写到 `docs/ci-logs/gradle-debug.log`
  方便定位（成功时不产生该文件）。

### APK 的如实留口

网页外联 5 个 CDN，因此 APK Debug 是**在线壳**：AndroidManifest 由 Capacitor 默认带
`android.permission.INTERNET`，WebView 联网加载这些资源。若需完全离线，
应把 5 个源本地化进 `www/vendor/` 并改 `index.html` 引用 —— 那会偏离「引入稳定外联资源」
的原始口径，故本轮不做。前台常驻通知与业务通知的渠道分工见
`hybrid-app-plugin/docs/NOTIFICATIONS.md`。

**APK Debug 的如实取舍**：CI 不预装 `@capacitor/local-notifications`。
它当前版本 Android 侧是 Kotlin 实现，`android/build.gradle` 用 `kotlin(...)` 简写，
需要宿主根 `build.gradle` 额外挂 Kotlin Gradle 插件；为一个可选能力给零构建模板加
原生构建配置不划算。网页 `Notification API` 与 `notify()` 的能力探测已完整实现，
`LocalNotifications` 分支会在插件存在时自动启用，无需改业务代码。


## 第 15 轮 · 固定段滑块

见 `docs/AUDIT-R15.md`：离散点是**固定段档位**说明，不是多余装饰；
撤回 R14 的全删结论，恢复按 step 的点阵，并修首尾两点与 stop
越出轨道底层区域的问题。涟漪/开关/按压裁决不变。

## 第 14 轮 · UI 全盘审查

见 `docs/AUDIT-R14.md`：滑块离散点按真源 `tickRadius=@null` 撤掉；
老版 `.ripple-ink` 换官方 material-web 状态层涟漪；
滑块按压只保留竖柄 `scaleY(.88)` 缩小，周边涟漪全删。
16 个落点逐个裁决，不留单点补丁。

## 第 13 轮 · 版本号与构建指纹

Pages 站点由 `scripts/assemble-site.py` 装配，所有本地资源引用注入内容
`?v=<sha256 前 10 位>`；入口 HTML `no-store`；设置底栏显示**构建指纹**。
这样部署后必然击穿 CDN/浏览器缓存，且能一眼看出当前是哪一版。
详见 `docs/VERIFY.md` 第 13 轮。

## 第 12 轮全盘审查

`docs/AUDIT-R12.md` 记录了版本裁决、**五条反复返工根因**（自引用断言、
真源链未闭合、缩略图当放大图、单点补丁、只读 CSS 文本不量渲染结果）、
全盘审查清单与新纪律。真源副本在 `docs/reference/mdc-1.14.0/`。
