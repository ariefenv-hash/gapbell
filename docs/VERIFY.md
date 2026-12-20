# GapBell 验证口径

## 三层自检

| 层 | 命令 | 覆盖 |
| --- | --- | --- |
| 静态 | `node scripts/verify.mjs` | 目录 / 外联资源 / 状态机锚点 / 音频 / 视觉 / 统计 / 纪律 / 工程接线，141 项 |
| 数值 | `node scripts/verify-scheduler.mjs` | 配置校验、随机边界、末尾保护全链路、暂停冻结、后台对齐、预设，30 项 |
| 浏览器 | `node scripts/browser-verify.mjs` | 真 Chrome + Playwright，45 项 |
| 主路径 | `NO_STUB=1 node scripts/browser-verify.mjs` | 不拦截外联，真实 GSAP / Chart.js / Lucide，45 项 |

浏览器脚本需要本地静态服务（ES Module 与 Worker 不能用 `file://`）：
`python3 -m http.server 8931 --bind 127.0.0.1`；
若 Playwright 不在默认位置，用 `PLAYWRIGHT_PATH=/abs/path/to/playwright/index.mjs` 指定。

## 已验证为真 bug 并修复的两处

1. **微休息结束后相位终点未归还主计时**：`phaseEndsAt` 被 10 秒微休息覆盖，
   下一 tick 立刻误判整轮结束。改为独立 `focusEndsAt` 字段，回 FOCUS 时还原。
2. **`[hidden]` 被作者样式覆盖**：`.modal{display:flex}` / `.snack{display:flex}` /
   `.mixer-body{display:grid}` / `.micro-veil{display:flex}` 会盖掉 UA 的
   `[hidden]{display:none}`，隐藏的统计弹窗仍拦截点击。加全局
   `[hidden]{display:none !important}` 兜底。

两处都是真 Chrome 交互跑出来的，不是静态推断。

## CI 真机编译暴露的 4 个问题（均已修复）

1. `@capacitor/local-notifications` 当前版 Android 侧为 Kotlin 实现，需要宿主根
   `build.gradle` 挂 Kotlin Gradle 插件 → 从 APK CI 摘掉该可选件，网页 Notification API
   与 `LocalNotifications` 分支探测保留。
2. `@capacitor/android` 8.6.2 编译目标 Java 21 → `setup-java` 由 17 升到 21。
3. `capacitor-audio-focus` 里 `setAcceptsDelayedFocus` 平台方法名不存在，
   正确为 `setAcceptsDelayedFocusGain` → 回插件仓修复并加防回归断言。
4. Capacitor 8 的 `Plugin.getActivity()` 返回 `AppCompatActivity`，但该依赖非传递；
   三个使用它的插件（foreground-wake / predictive-back / system-insets）各补
   `androidx.appcompat:appcompat:1.7.0` 编译依赖，`verify.mjs` 加了逐插件断言。

前两个属工程接线，后两个是**只有真机 Gradle 编译才能暴露**的 Java 层错误，
静态自检与 tsc 都抓不到；插件仓的 `scripts/verify.mjs` 已升到 373 项。
APK Debug CI #9 全绿，artifact `gapbell-debug-apk` 已产出。

## 纪律回源

严格遵循 `md3e-try/形状库与加载器滥用禁令.md`：无 35 形状库、无背景拼贴、
无 `M3LoadingIndicator` / 7 形 Morph、形状不绑语义。呼吸光环由 FOCUS 状态驱动，
进度光球由 `MICRO_BREAK` 触发，均非加载组件。

## 如实留口

- APK Debug 是**在线壳**：5 个外联 CDN 在 WebView 里需联网；完全离线需本地化到
  `www/vendor/` 并改 `index.html`，与本轮「引入稳定外联资源」口径冲突，故未做。
- 浏览器验证在本地 http + stub / 真实外联两套各跑一遍；Pages 站点与 APK 内
  WebView 的实际观感由 CI 构建成功 + 静态一致性保证，未做真机目测。
- 桌面通知、Wake Lock 在桌面 Chrome 的能力探测已接，真机授权弹窗与后台保活
  需宿主 App 复核。
