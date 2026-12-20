# GapBell 验证口径

## 三层自检

| 层 | 命令 | 覆盖 |
| --- | --- | --- |
| 静态 | `node scripts/verify.mjs` | 目录 / 外联 / 状态机 / 音频 / 视觉 / 统计 / 纪律 / 工程接线，257 项 |
| 数值 | `node scripts/verify-scheduler.mjs` | 配置校验、随机边界、末尾保护全链路、暂停冻结、后台对齐、预设，30 项 |
| 音频 | `node scripts/verify-audio-loop.mjs` | 三通道 × 5 轮：循环点连续 / 无静音凹陷 / 无 NaN / 旧实现凹陷对照，110 项 |
| 频谱 | `node scripts/verify-audio-spectrum.mjs` | FFT/Welch 倍频程斜率：白 0 / 粉 -3 / 棕 -6 dB/oct、雨滴共振带、低频壁炉感，36 项 |
| 站点 | `python3 scripts/assemble-site.py` + `node scripts/verify-site.mjs` | `_site` 内容版本化装配：缓存击穿、引用闭合、指纹可见、源码↔站点一致，24 项 |
| 线上形态 | `BASE_URL=http://127.0.0.1:8932/ NO_STUB=1 node scripts/browser-verify.mjs` | 对装配后的 `_site` 跑完整真浏览器套件，105 项 |
| 浏览器 | `node scripts/browser-verify.mjs` | 真 Chrome + Playwright，103 项 |
| 主路径 | `NO_STUB=1 node scripts/browser-verify.mjs` | 不拦截外联，真实 GSAP / Chart.js / Lucide，103 项 |

浏览器脚本需要本地静态服务（ES Module 与 Worker 不能用 `file://`）：
`python3 -m http.server 8931 --bind 127.0.0.1`；
若 Playwright 不在默认位置，用 `PLAYWRIGHT_PATH=/abs/path/to/playwright/index.mjs` 指定。

## 第 10 轮：用户真机截图指出的四处「没踩纪律」

回源真源：**MDC-Android 1.14.0** `materialswitch/{tokens,dimens}.xml`、
`slider/tokens.xml`，以及实验田根目录 `形状库与加载器滥用禁令.md` 的扁平化口径。

1. **Switch 手柄被拉伸、无勾叉**。旧实现 checked 态把 `::after` 的 `width` 从 16px
   改成 20px，正圆变椭圆；且两态都没有图标。官方：
   `m3_comp_switch_track_width=52dp / _height=32dp`、
   `mtrl_switch_thumb_size=32dp`、`mtrl_switch_thumb_icon_size=16dp`，
   且 `md.comp.switch` 有 selected / unselected 两组 icon。
   改为 32px 正圆基准 + `scale(.75)`/`scale(1)` 等比切换 + `translateX(20px)` 位移，
   图标未选中 × / 选中 ✓ 用纯 CSS 线段拼出，位移与手柄同步。
2. **滑块是原生换皮**。旧实现 5px 细轨 + 18px 圆点，正是 M3 旧样式而非 M3E。
   官方 `m3_comp_slider_inactive_track_height=16dp`、
   `m3_comp_slider_active_handle_width=4dp / _height=44dp`、
   `m3_comp_slider_stop_indicator_size=4dp`。改为 16px 圆角粗轨 +
   4×44px 细竖条手柄（`margin-top:-14px` 居中）+ 等距 stop 点阵。
   **诚实标注为 Web 近似**：6dp leading space 未逐值复刻、点阵为近似。
3. **光球拟物高光**。旧 `radialGradient#orbGrad` 让暗场中央像 3D 球，
   `.halo-core` / `.brand-mark` 还有发光 `box-shadow`，与扁平化 UI 冲突。
   删掉径向渐变与发光，改纯色圆盘 + 细描边 + 扁平进度环；halo 三层也改纯色描边圆环；
   `--scrim` 提到 `#080a0f` 完全不透明，主界面不再透出。
4. **白噪音不是无缝衔接**。旧做法把首尾各自淡到 0，循环点每 4 秒一次
   可听的音量凹陷；粉噪滤波器状态、棕噪积分器 `last` 还在循环点瞬间跳变。
   改为真正的**循环 crossfade**：多生成 50ms 样本，把头部 fade 段从
   「尾部状态的延续」渐变回原始头部，使 `out[0]` 是 `out[len-1]` 的下一帧。
   抽出纯函数 `generateLoopNoise()` 供 `verify-audio-loop.mjs` 数值核验。

`scripts/verify.mjs` 为这四条各加了防回归断言（含「不得靠改 width 拉伸」
「不得用默认圆点」「不得有 orbGrad / 发光 box-shadow」「不得有 d[i] *= f」），
`browser-verify.mjs` 加了正圆手柄 / 勾叉 / 16px 轨道 / 4×44 手柄 / 扁平暗场的真浏览器断言。
Chrome 不暴露 `::-webkit-slider-*` 伪元素的 computed style，滑块部分按同源 CSS 规则核验。

## 第 15 轮：离散点误判更正（固定段完整、首尾不越界）

`docs/AUDIT-R15.md` 是当前口径，更正 R14 §1.1 的「整体删除」结论。

- **撤回误判**：`tickRadius*=@null` 是 `Widget.Material3.Slider` 的**样式默认值**
  而非禁令；`BaseSlider.drawTicks()` 在应用显式指定半径时启用，真源另有
  `tickColorActive/Inactive` 与 `mtrl_slider_tick_min_spacing=8dp`。
  按用户产品语义显式启用：点阵对应 `step`，表达「固定段 / 离散档位」，
  区别于无级调节。删到只剩末端 1 个点等于把语义删没了。
- **修真正的 bug**：第 12 轮 `cx=0` 与 `cx=trackW` 的 r=2 圆各有一半
  落在 16dp 全圆角轨道之外，`.sl-stop` 同样越界 2px —— 即用户说的
  「两端的那个点超出了滑块的底层的区域」。现坐标内缩 `[r, trackW-r]`，
  stop 改 `margin-left:-4px`，实测 `minX=0 / maxX≤trackW / stop 右缘=轨道右端`。
- 中间固定段完整保留：按 step 推导档数、8dp 最小间距抽稀、active/inactive
  双色、thumb ±8dp 避让、末端与 stop 去重、按压态不消失。
- 第 14 轮的涟漪版本 / 竖柄缩小 / 开关裁决**不变**。

验证：静态 257 / 状态机 30 / 循环噪声 110 / 频谱 36 / 站点 24 /
真 Chrome 103（源码）与 105（装配站点真外联）全绿；新增固定段密集档位
放大截图，逐张 read 后交付。

## 第 14 轮：UI 全盘精修（离散点 / 涟漪版本 / 滑块按压）

`docs/AUDIT-R14.md` 是全盘审查清单（16 个落点逐个裁决）。要点：

- **删离散点**：`slider/styles.xml` 的 `tickRadiusActive/Inactive=@null` →
  官方 M3 滑块无整排刻度；第 12 轮按 step 自造的 23 个点整体删除，
  `.sl-ticks` 容器/生成逻辑/CSS 全删，只留末端 1 个 4dp stop indicator。
- **换新版涟漪**：第 12 轮的 `.ripple-ink` 老式 span 扩散退役，改官方
  material-web `ripple.css` 状态层（实验田 archives 内同款）：5 个 `@property`、
  双层 radial-gradient、hover 8% / press 10%、press 450ms / release 375ms、
  触点 `--ripple-x/y`、`currentColor` 自适应、`MINIMUM_PRESS_MS=225`、
  键盘触发走中心。CSS 里**重复的两份**旧涟漪段全部清掉。
  `.ripple` 元素上的 `background` 简写改 `background-color`，避免清掉状态层。
- **滑块按压只缩小**：删 `.sl-halo`/`.sl-ink` 周边涟漪，
  `scaleY(0.88)` 一处缩小，JS 只切 `is-pressed` 类。
- 范围裁剪如实标注：实验田 WebGL2 framework/systemui 着色器引擎未移植，
  本工具取同源官方 CSS 状态层口径，不冒充逐帧精确。

验证：静态 249 / 状态机 30 / 循环噪声 110 / 频谱 36 / 站点 24 /
真 Chrome 97（源码）与 99（装配站点真外联）全绿；新增按压态、涟漪态、
滑块放大等自查截图，均放大后逐张 read 才交付。

## 第 13 轮：Pages「部署成功但页面没变」的缓存击穿

**症状**：`deploy-pages` #7 全绿、`8711616` 已推，但用户 09:11 在
`ariefenv-hash.github.io/gapbell/` 看到的开关小球仍是**顶满轨道的旧样式**；
实验田 `md3e-try` 的 `AospExpressiveSwitch` 展示（24dp 圆 / 52×32dp 轨道，
圆右缘留 4dp）是对的参照。

**真因**：不是代码没改，也不是抄错版本 —— 是 `index.html` 引用
`css/custom.css` / `js/main.js` **没有版本号**。GitHub Pages 对静态资源给
`max-age=600`，移动端 Chrome 还会启发式缓存；部署成功只换了服务器上的字节，
浏览器在缓存窗口内刷新仍取旧 CSS。上一轮所有「线上 20 文件逐位一致」的
核对都是**从仓库侧**做的，恰恰漏了「客户端实际加载哪个 URL」这一层。

**修法（零构建，CI 内完成，仓库源码结构不变）**：
1. `scripts/assemble-site.py` 装配 `_site/`：版本号 = 所有 css/js 内容
   sha256 前 10 位；把 `index.html` 的 CSS/JS 引用、4 条静态 import、
   `new URL('./timer-worker.js', import.meta.url)` 全部注入 `?v=<hash>`；
   并把设置面板底栏的 `<span id="build-stamp">dev</span>` 换成该 hash。
2. `index.html` 入口加 `Cache-Control: no-cache, no-store, must-revalidate`
   与 Pragma/Expires，保证 HTML 本身不会被缓存。
3. 构建指纹放在**不需滚动即可见**的底栏左侧（初版放在 modal-body 末尾，
   自查截图时发现要滚动才看得到，已移到 modal-foot）。用户打开设置就能
   一眼确认自己看的是哪一版，不用再靠猜。
4. `scripts/verify-site.mjs` 校验版本一致、裸引用为 0、资源存在、
   源码↔站点除引用改写外逐字一致；Pages CI 装配后紧接着跑。
5. `browser-verify.mjs` 支持 `BASE_URL`，对装配后的 `_site` 独立跑完整套件，
   并断言资源引用与指纹同版本。

**验证**：装配后站点 `version fbc3c5ff23`，真浏览器量得
`thumb box 32 / scale 0.75 / 可见圆 24 / 轨道高 32` —— 与实验田组件展示、
与 MDC 1.14.0 `strings.xml` 的 `A12,12` 一致，不再顶满。
静态 225 / 站点 24 / 线上形态 91，全绿。

**留口**：本沙盒出口对 `github.io` 整域 403，无法直接 GET 线上页复核；
依据是新 CI 两个步骤全绿 + 装配站点真浏览器逐项验证。用户侧若旧标签页
仍显示无指纹的旧设置面板，**强制刷新一次**即可，之后版本号机制保证不再复发。

## 第 12 轮：全盘审查 + 真源链闭合 + 触控涟漪 + 音频仿真

详见 `docs/AUDIT-R12.md`（当前口径）。要点：版本没抄错（MDC 1.14.0 是最新版），
错在只看了 `tokens.xml` 就自造几何；本轮把 `styles.xml`/`dimens.xml`/
`strings.xml`/`drawable`/`BaseSlider.java` 一次拉齐并入库做真源派生断言。

- Switch 可见圆按 pathData：checked 24dp（`scale(.75)`）、unchecked 16dp（`scale(.5)`）、
  pressed 28dp，不再让 32dp 圆顶满轨道
- Slider 重建：6dp 双侧断口 / 2dp 内圆角 / 16dp 侧边距 / step 推导 tick /
  末端单 stop indicator / 4×44dp 手柄；原生 range 只作透明交互层
- 触控涟漪覆盖全控件，开关轨道内裁剪、滑块补 ink + halo（官方 halo 透明，如实标注）
- 白噪音声学仿真 + 频谱验证；提示音加拍频、上扬 chirp、程序化混响 IR
- 断言从「验证我写下的值」改为「从真源副本解析期望值」，浏览器改量真实 DOM

## 第 11 轮：勾图标断笔（用户要求「甩截图前先自己看」）

上轮把勾画成两个尺寸不同的伪元素矩形、各自绕自身中心 `rotate(45deg)` / `rotate(-45deg)`：
`::before` 是 6×2、`::after` 是 9×2，`left/top` 又是拍脑袋给的值 —— 端点根本接不上，
放大看就是中间断笔。而上一轮交付时只 read 了 52×33 的小图就宣称「勾叉都在」，
属于没自查就甩图。

改为 `.switch-icon` 内嵌 16×16 SVG：
- 勾 `d="M3 8.4 L6.4 11.8 L13 4.6"` —— **单条连续折线**，两段共享拐点 (6.4,11.8)，
  由 `stroke-linejoin="round"` 保证转折处圆润连续；
- 叉 `d="M4.6 4.6 L11.4 11.4 M11.4 4.6 L4.6 11.4"` —— 语义上本就是两笔；
- CSS 只切 `.ico-check` / `.ico-close` 的 opacity，不再有一堆魔法数字。

**这轮先自查再交付**：生成 10 倍放大的真浏览器截图并逐张 read，确认勾一笔连续、
叉交于中心、手柄正圆、轨道 52×32、滑块粗轨细竖条与 stop 点阵均正常。

防回归断言：
- `verify.mjs` 校验勾 `d` 恰为单条 `M→L→L`（M=1, L=2），且 CSS 中不再出现
  `width: 6px; height: 2px` 或 `.switch-icon::before`；
- `browser-verify.mjs` 用 canvas `Path2D` **真实描边**这条 path，对墨迹做 4-连通
  flood fill，断言 `blobs === 1`；并注入一条「第二笔起点错开 3.2px」的断笔 path
  作对照，断言 `blobs >= 2`，证明该检查确实能抓到断笔，不是摆设；
- 顺手把开关态改成 `ensureDebug(want)` 显式控制，消除用例间隐式 checked 状态依赖。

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
