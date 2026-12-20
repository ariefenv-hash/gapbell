#!/usr/bin/env node
/**
 * GapBell 静态自检：零依赖，node scripts/verify.mjs
 * 目录 / 外联资源 / 状态机 / 音频 / 视觉 / 统计 / 纪律 / 工程接线。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ok = [], bad = [];
const check = (c, m) => (c ? ok : bad).push(m);
const has = (p) => existsSync(join(ROOT, p));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const FILES = ['index.html', 'css/custom.css', 'js/main.js', 'js/scheduler.js',
  'js/timer-worker.js', 'js/audio.js', 'js/vfx.js', 'js/stats.js'];
for (const f of FILES) check(has(f), `目录文件 ${f}`);

const html = read('index.html');
for (const k of ['@tailwindcss/browser@4', 'gsap@3.13.0/dist/gsap.min.js', 'unpkg.com/lucide',
  'cdn.jsdelivr.net/npm/chart.js', 'fonts.googleapis.com', 'JetBrains+Mono',
  'Noto+Sans+SC', 'Inter', 'type="module" src="js/main.js"',
  'btn-preview', 'micro-veil', 'snack', 'modal-settings', 'modal-stats',
  'duck-toggle', 'sl-rain', 'sl-pink', 'sl-brown']) check(html.includes(k), `index.html ${k}`);
check((html.match(/class="switch-icon"/g) || []).length === 3, '三处 Switch 均有勾叉图标');
check(!html.includes('orbGrad') && !html.includes('radialGradient'), '光球无径向渐变高光');
check(html.includes('fill="rgba(232,184,119,.16)"'), '光球为扁平纯色圆盘');
// 勾图标断笔防回归：单条连续 path，不用两个各自 rotate 的伪元素矩形
const tickD = (html.match(/class="ico-check"\s+d="([^"]+)"/) || [])[1] || '';
check(tickD === 'M3 8.4 L6.4 11.8 L13 4.6', `勾为单条连续折线 (${tickD})`);
check((tickD.match(/M/g) || []).length === 1 && (tickD.match(/L/g) || []).length === 2,
  '勾只有一个起点、两段共享拐点');
for (const k of ['.ico-check', '.ico-close', 'svg viewBox="0 0 16 16"'])
  check(html.includes(k) || read('css/custom.css').includes(k), `图标 ${k}`);
const css = read('css/custom.css');
for (const k of ['--md-sys-color-', 'backdrop-filter', 'prefers-reduced-motion',
  'font-variant-numeric: tabular-nums', 'clip-path: polygon', '@property --ripple-scale',
  'min-height: 44px', '100dvh', '::-webkit-slider-thumb', '.slider-shell'])
  check(css.includes(k), `custom.css ${k}`);
check(!css.includes('@keyframes orb'), 'custom.css 不藏逐帧形变');

// ===== 真源派生断言（关键修复：不再验证「我写下的值」，而是验证「真源的值」）=====
// 之前每条断言都是 css.includes('width: 32px') 这种自引用检查：
// 规格抄错了也照样全绿，正是反复返工的根因之一。
// 现在从 docs/reference/mdc-1.14.0/ 的真源副本解析出期望几何，再回查 CSS/JS。
const REF = 'docs/reference/mdc-1.14.0/';
const ref = (f) => read(REF + f);
const swStrings = ref('materialswitch-strings.xml');
const swTokens = ref('materialswitch-tokens.xml');
const swDimens = ref('materialswitch-dimens.xml');
const slStyles = ref('slider-styles.xml');
const slTokens = ref('slider-tokens.xml');
const slDimens = ref('slider-dimens.xml');
const bs = ref('BaseSlider-excerpt.txt');

const dim = (text, name) => {
  const m = text.match(new RegExp(`<dimen name="${name}">([^<]+)</dimen>`));
  return m ? m[1] : null;
};
const styleItem = (text, style, name) => {
  const block = text.match(new RegExp(`<style name="${style}"[\\s\\S]*?</style>`));
  if (!block) return null;
  const m = block[0].match(new RegExp(`<item name="${name}">([^<]+)</item>`));
  return m ? m[1] : null;
};
// 从 pathData 的 A<r>,<r> 解析可见圆半径（viewport 32 → 直径 2r dp）
const radiusOf = (name) => {
  const m = swStrings.match(new RegExp(`<string name="${name}"[^>]*>([^<]+)</string>`));
  if (!m) return null;
  const a = m[1].match(/A([\d.]+),/);
  return a ? Number(a[1]) : null;
};
const R_CHECKED = radiusOf('mtrl_switch_thumb_path_checked');
const R_UNCHECKED = radiusOf('mtrl_switch_thumb_path_unchecked');
const R_PRESSED = radiusOf('mtrl_switch_thumb_path_pressed');
check(R_CHECKED === 12 && R_UNCHECKED === 8 && R_PRESSED === 14,
  `真源 pathData 半径 checked=12 / unchecked=8 / pressed=14（实得 ${R_CHECKED}/${R_UNCHECKED}/${R_PRESSED}）`);
check(swTokens.includes('m3_comp_switch_track_height">32dp') &&
      swTokens.includes('m3_comp_switch_track_width">52dp'), '真源 track 52×32dp');
check(dim(swDimens, 'mtrl_switch_thumb_icon_size') === '16dp', '真源 thumb icon 16dp');
check(dim(swDimens, 'mtrl_switch_thumb_size') === '32dp', '真源 thumb drawable 盒子 32dp');

// CSS 必须按真源比例实现：可见圆 = box × scale
const CSS_TEXT = css;
const TB = 32; // CSS 里 32px drawable 盒子
const sChecked = (2 * R_CHECKED) / TB, sUnchecked = (2 * R_UNCHECKED) / TB, sPressed = (2 * R_PRESSED) / TB;
const numScale = (rule) => {
  const m = CSS_TEXT.match(new RegExp(rule + '[^}]*transform:[^;]*scale\\(([\\d.]+)\\)'));
  return m ? Number(m[1]) : null;
};
check(Math.abs(numScale('\\.switch-track::after') - sUnchecked) < 1e-6,
  `CSS 未选中 scale=${numScale('\\.switch-track::after')} = 真源 ${sUnchecked}（可见圆 ${2 * R_UNCHECKED}dp）`);
check(Math.abs(numScale('input:checked \\+ \\.switch-track::after') - sChecked) < 1e-6,
  `CSS 选中 scale=${numScale('input:checked \\+ \\.switch-track::after')} = 真源 ${sChecked}（可见圆 ${2 * R_CHECKED}dp，不是 32dp 顶满）`);
check(Math.abs(numScale('\\.switch-row:active \\.switch-track::after') - sPressed) < 1e-6,
  `CSS 按下 scale=${numScale('\\.switch-row:active \\.switch-track::after')} = 真源 ${sPressed}（${2 * R_PRESSED}dp）`);
check(!/switch-track::after[^}]*width:\s*20px/.test(CSS_TEXT.replace(/\n/g, '')),
  'Switch 手柄不靠改 width 拉伸');
check(CSS_TEXT.includes('width: 52px; height: 32px'), 'CSS track 52×32');
check(CSS_TEXT.includes('.switch-icon'), 'CSS 有勾叉图标容器');
check(!CSS_TEXT.includes('width: 6px; height: 2px'), '不再有各自旋转的断笔线段');
check(!CSS_TEXT.includes('.switch-icon::before'), '勾叉不靠伪元素矩形拼');

// Slider：从 styles.xml 的 Widget.Material3.Slider 派生真值
const S = 'Widget.Material3.Slider';
check(styleItem(slStyles, S, 'trackHeight') === '@dimen/m3_comp_slider_inactive_track_height',
  '真源 trackHeight 来自 m3_comp_slider_inactive_track_height');
const trackH = dim(slTokens, 'm3_comp_slider_inactive_track_height');
const thumbW = dim(slTokens, 'm3_comp_slider_active_handle_width');
const thumbH = dim(slTokens, 'm3_comp_slider_active_handle_height');
const gap = dim(slTokens, 'm3_comp_slider_active_handle_leading_space');
const stop = dim(slTokens, 'm3_comp_slider_stop_indicator_size');
const side = dim(slDimens, 'mtrl_slider_track_side_padding');
check(trackH === '16dp' && thumbW === '4dp' && thumbH === '44dp',
  `真源 16dp 轨 / 4×44dp 手柄（实得 ${trackH}/${thumbW}/${thumbH}）`);
check(gap === '6dp' && stop === '4dp' && side === '16dp',
  `真源 gap=6dp / stop=4dp / sidePadding=16dp（实得 ${gap}/${stop}/${side}）`);
check(styleItem(slStyles, S, 'trackInsideCornerSize') === '2dp', '真源内侧圆角 2dp');
check(styleItem(slStyles, S, 'haloColor') === '#00FFFFFF', '真源 halo 透明（涟漪是 Web 侧补强）');
check(styleItem(slStyles, S, 'tickRadiusActive') === '@null' &&
      styleItem(slStyles, S, 'tickRadiusInactive') === '@null',
  '真源：M3 tickRadius @null 是样式默认值（非禁令）');
check(styleItem(slStyles, S, 'tickColorActive') === '@color/m3_slider_active_tick_marks_color' &&
      styleItem(slStyles, S, 'tickColorInactive') === '@color/m3_slider_inactive_tick_marks_color',
  '真源：M3 仍提供 tickColorActive/Inactive（drawTicks 可显式启用）');
check(read('docs/reference/mdc-1.14.0/slider-dimens.xml').includes('mtrl_slider_tick_min_spacing">8dp'),
  '真源：tick 最小间距 8dp');
check(styleItem(slStyles, 'Base.Widget.MaterialComponents.Slider', 'tickRadiusActive') === '@dimen/mtrl_slider_tick_radius',
  '真源：1dp 刻度只属 M2 legacy');
check(bs.includes('maybeDrawStopIndicator') && bs.includes('isOverlappingThumb'),
  '真源：stop 只在末端、drawTicks 是应用可显式启用的能力');

// CSS/JS 与真源一致
for (const k of [`--gap: ${gap.replace('dp', 'px')}`, `--track-side: ${side.replace('dp', 'px')}`,
                 `height: ${trackH.replace('dp', 'px')}; border-radius: 8px`,
                 `width: ${thumbW.replace('dp', 'px')}; height: ${thumbH.replace('dp', 'px')}`,
                 'border-radius: 8px 2px 2px 8px', 'border-radius: 2px 8px 8px 2px'])
  check(CSS_TEXT.includes(k), `CSS 对齐真源 ${k}`);
const MAIN = read('js/main.js');
check(MAIN.includes('const SL = { side: 16, gap: 6, thumb: 4, track: 16 }'),
  'JS 几何常量与真源一致（16/6/4/16）');
check(MAIN.includes('SL.gap + SL.thumb / 2'), 'JS stop 重叠阈值 = gap + thumbWidth/2（同 drawStopIndicator）');
// ===== 第 15 轮：固定段点阵（用户裁决），撤回第 14 轮「全删」结论 =====
check(MAIN.includes('Math.floor((max - min) / step) + 1'), 'JS 按 step 推导固定段档数');
check(CSS_TEXT.includes('.sl-ticks') && MAIN.includes("make('sl-ticks')"),
  '离散点容器与生成逻辑齐备');
check(!CSS_TEXT.includes('10% 16px repeat-x'), '不再铺自造的 10% 等距点阵');
check(MAIN.includes('const R = 2, inset = R;') && MAIN.includes('trackW - 2 * inset'),
  '点阵坐标内缩 r，首尾圆完整落在轨道内');
check(MAIN.includes('Math.ceil(8 / spacing)'), '按真源 tick 最小间距 8dp 抽稀');
check(MAIN.includes('Math.abs(x - fill) <= overlap') &&
      MAIN.includes('stopVisible && Math.abs(x - (trackW - 2)) <= 4'),
  '跳过 thumb 附近 ±8dp、末端由 stop 表达避免叠点');
check(MAIN.includes('tickColorActive / Inactive') && MAIN.includes('const c = x < fill ? onPrimary : onSecondary'),
  '按真源 tickColorActive/Inactive 双色');
check(CSS_TEXT.includes('margin: -2px 0 0 -4px'), 'stop indicator 内缩 4px，不越出轨道底层');
check(MAIN.includes('第 15 轮（用户裁决）') && MAIN.includes('默认关闭'),
  'JS 注明第 15 轮口径：@null 是默认关闭而非禁令');
check(has('docs/AUDIT-R15.md'), '第 15 轮全盘审查文档');
// ===== 第 14 轮全盘审查：涟漪版本 + 按压反馈的唯一裁决 =====
// 新版 = 官方 material-web ripple.css 状态层（实验田 archives 内同款）。
// 精确值从真源抄录后固化为断言，不再自引用「我写下了什么」。
const RIPPLE_TRUTH = {
  props: ['--ripple-scale', '--ripple-hover-opacity', '--ripple-press-opacity', '--ripple-x', '--ripple-y'],
  hover: '8%', press: '10%', pressTransition: '100ms linear',
  pressAnim: 'ripple-press forwards 450ms cubic-bezier(0.2, 0, 0, 1)',
  release: 'ripple-release 375ms linear', minPress: 225,
};
check(RIPPLE_TRUTH.props.every((k) => CSS_TEXT.includes(`@property ${k}`)),
  '新版涟漪：5 个 @property 百分比属性齐');
check(CSS_TEXT.includes('--ripple-color: currentColor'),
  '新版涟漪色用官方 currentColor（随各控件 on-* 自适应）');
check(CSS_TEXT.includes(`--ripple-hover-opacity: ${RIPPLE_TRUTH.hover}`), '新版涟漪 hover 8%');
check(CSS_TEXT.includes(`--ripple-press-opacity: ${RIPPLE_TRUTH.press}`), '新版涟漪 press 10%');
check(CSS_TEXT.includes(`--ripple-press-transition: --ripple-press-opacity ${RIPPLE_TRUTH.pressTransition}`),
  '新版涟漪 press 过渡 100ms linear');
check(CSS_TEXT.includes(`--ripple-animation: ${RIPPLE_TRUTH.pressAnim}`), '新版涟漪 press 450ms');
check(CSS_TEXT.includes(`--ripple-animation: ${RIPPLE_TRUTH.release}`), '新版涟漪 release 375ms');
check(CSS_TEXT.includes('radial-gradient(circle at var(--ripple-x) var(--ripple-y)'),
  '新版涟漪：触点 radial-gradient 状态层（非 span 扩散）');
check(CSS_TEXT.includes('@keyframes ripple-press') && CSS_TEXT.includes('@keyframes ripple-release'),
  '新版涟漪：press/release 两个 keyframes');
check(MAIN.includes(`RIPPLE_PRESS_MS = ${RIPPLE_TRUTH.minPress}`),
  'JS 短点击保底 225ms（同 setupRipple）');
check(MAIN.includes('activateRipple') && MAIN.includes("--ripple-x"),
  'JS 激活新版状态层并注入触点');
check(MAIN.includes("x.animationName === 'ripple-press'"), 'JS 重播 press 动画（同 setupRipple）');
// 老版涟漪零残留（代码层，注释里的历史说明除外）
check(!CSS_TEXT.includes('.ripple-ink {') && !CSS_TEXT.includes('@keyframes ripple-out'),
  '老版 .ripple-ink span 扩散已删');
check(!CSS_TEXT.includes('.sl-halo {') && !CSS_TEXT.includes('.sl-ink {'),
  '滑块周边 halo/ink 涟漪已删');
check(!MAIN.includes("className = 'ripple-ink'") && !MAIN.includes("className = 'sl-ink'"),
  'JS 不再生成任何涟漪 span');
check(!MAIN.includes('spawnRipple'), '老版 spawnRipple 已退役');
// 滑块按压：只竖柄缩小
check(CSS_TEXT.includes('.slider-shell.is-pressed .sl-thumb { transform: scaleY(0.88); }'),
  '滑块按压只竖柄缩小 scaleY(.88)');
check(!CSS_TEXT.includes('scaleY(1.06)') && !CSS_TEXT.includes('scaleY(1.10)'),
  '不再有放大/缩放过度的旧反馈');
check(MAIN.includes("shell.classList.add('is-pressed')"), 'JS 按压仅切 is-pressed 类');
// background 简写不得清掉状态层
check(!/\.ripple[^{}]*\{[^}]*background:\s/.test(CSS_TEXT.replace(/--ripple[^;]*;/g, '')),
  '.ripple 规则内无 background 简写');
check(CSS_TEXT.includes('background-color: var(--md-sys-color-surface-container-high)') &&
      CSS_TEXT.includes('background-color: var(--md-sys-color-primary); box-shadow: none;'),
  '开关轨道用 background-color，保住 background-image 状态层');

// 纪律 3：扁平化
check(CSS_TEXT.includes('--scrim: #080a0f'), '暗场完全不透明，不透出主界面');
check(!CSS_TEXT.includes('radial-gradient(circle, rgba(232,184,119,.10)'), 'halo 无球面径向渐变');
check(!CSS_TEXT.includes('box-shadow: 0 0 60px'), 'halo-core 无发光高光');
check(!CSS_TEXT.includes('box-shadow: 0 0 14px'), 'brand-mark 无发光高光');

const sch = read('js/scheduler.js');
for (const k of ["IDLE: 'IDLE'", "FOCUS: 'FOCUS'", "MICRO_BREAK: 'MICRO_BREAK'",
  "LONG_BREAK: 'LONG_BREAK'", "PAUSED: 'PAUSED'", 'Date.now()', 'phaseEndsAt',
  'nextDelayMs', 'minIntervalMs + rng()', 'TAIL_GUARD_MS = 45', 'TAIL_BUFFER_MS = 30',
  'frozenPhaseMs', 'frozenDelayMs', 'focusSegmentStart', 'onSkipLast'])
  check(sch.includes(k), `scheduler ${k}`);
check(!/seconds--/.test(sch), 'scheduler 不用 seconds-- 累加');
for (const id of ['starter', 'classic', 'ultradian']) check(sch.includes(`${id}: preset(`), `预设 ${id}`);

const worker = read('js/timer-worker.js');
for (const k of ['setInterval', 'postMessage', "type: 'tick'", 'TICK_MS = 200', 'Date.now()'])
  check(worker.includes(k), `worker ${k}`);

const au = read('js/audio.js');
for (const k of ['AudioContext', 'playBreakStart', 'playBreakEnd', 'playSessionComplete',
  'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'DUCK_SCALE = 0.35',
  'DUCK_OUT_S = 0.8', 'DUCK_IN_S = 1.2', 'setDuckEnabled', 'cleanupCues',
  '西藏颂钵', '禅意木鱼', '清晨水滴', '_noiseBuffer', 'loop = true'])
  check(au.includes(k), `audio ${k}`);
for (const k of ['generateLoopNoise', 'LOOP_FADE_SECONDS', 'd[len + i] * (1 - w) + d[i] * w',
                 '循环 crossfade', 'Float32Array'])
  check(au.includes(k), `循环噪声 ${k}`);
check(!au.includes('d[i] *= f'), '不再用首尾淡到 0 制造凹陷');
check(has('scripts/verify-audio-loop.mjs'), '循环噪声数值测试存在');
check(has('scripts/verify-audio-spectrum.mjs'), '频谱准确性测试存在');
for (const k of ['generateWhiteNoise', 'generateReverbIR', 'generateLoopNoise',
                 '泊松雨滴', 'Paul Kellet', 'DC 阻断', 'beating', 'chirp',
                 'createConvolver', 'modes', 'wet.gain.value = 0.16'])
  check(au.includes(k), `音频仿真 ${k}`);
check(au.includes('chirp: 0.32') && au.includes('chirp: -0.05'),
  '水滴上扬 chirp / 木鱼轻微下滑（物理方向未搞反）');
check(au.includes('beating: 0.0035'), '颂钵近频模态拍频');
check(has('docs/reference/mdc-1.14.0/materialswitch-strings.xml'), '真源副本：switch pathData');
check(has('docs/reference/mdc-1.14.0/slider-styles.xml'), '真源副本：slider styles');
check(has('docs/reference/mdc-1.14.0/BaseSlider-excerpt.txt'), '真源副本：BaseSlider 关键方法');
check(has('docs/AUDIT-R12.md'), '全盘审查与返工根因文档');
// 第 13 轮：Pages 缓存击穿（部署 success 但浏览器仍拿旧 CSS 的实错）
check(has('scripts/assemble-site.py'), '站点装配脚本存在');
check(has('scripts/verify-site.mjs'), '站点版本化校验存在');
check(html.includes('no-cache, no-store, must-revalidate'), '入口 HTML 禁用缓存');
check(html.includes('id="build-stamp"'), '设置面板有可见构建指纹');
check(css.includes('.build-stamp'), '构建指纹有弱化样式');
const pg = read('.github/workflows/deploy-pages.yml');
check(pg.includes('python3 scripts/assemble-site.py'), 'Pages CI 调用装配脚本');
check(pg.includes('node scripts/verify-site.mjs'), 'Pages CI 校验版本化引用');
check(pg.includes('verify-audio-spectrum.mjs'), 'Pages CI 接频谱验证');
const asm = read('scripts/assemble-site.py');
for (const k of ['sha256', '?v=', 'build-stamp', 'no-store', "import.meta.url", '裸引用'])
  check(asm.includes(k), `装配脚本 ${k}`);

// 全量核查：模块导出不得「定义了没消费」（纪律：改哪个板块就全量核查哪个板块）
const ALL_SRC = FILES.map(read).join('\n');
for (const m of ALL_SRC.matchAll(/export const ([A-Z][A-Z0-9_]{2,})\s*=/g)) {
  const n = m[1];
  check((ALL_SRC.match(new RegExp('\\b' + n + '\\b', 'g')) || []).length > 1,
    `导出常量 ${n} 有消费点`);
}
check(!/\/\/\s*TODO|\/\*\s*TODO|FIXME/.test(ALL_SRC), '无 TODO / FIXME');
check(!/requestAnimationFrame|iterations\s*:\s*Infinity|infinite/.test(css),
  '无 rAF 循环 / 无限迭代动画（形状与加载器禁令）');

const vf = read('js/vfx.js');
for (const k of ['window.gsap', 'startBreathing', 'showMicroBreak', 'hideMicroBreak',
  'transitionState', 'prefers-reduced-motion', 'strokeDashoffset', 'openModal', 'closeModal'])
  check(vf.includes(k), `vfx ${k}`);
for (const k of ['M3LoadingIndicator', 'MaterialShapes', '35 形状', '7 形'])
  check(!vf.includes(k), `vfx 不引入禁令对象 ${k}`);

const st = read('js/stats.js');
for (const k of ["localStorage.getItem(KEY)", 'recordSession', 'recordRecall',
  'bindRecallPrompt', 'PROMPT_MS = 6000', 'renderCharts', 'window.Chart',
  'chart-flow', 'chart-daily', 'data-recall', 'totalFocusMinutes', 'totalMicroBreaks'])
  check(st.includes(k), `stats ${k}`);

const main = read('js/main.js');
for (const k of ["new Worker(new URL('./timer-worker.js'", 'document.title =',
  "e.code === 'Space'", "e.key === 'Escape'", "e.key === 'm'", "e.key === '1'",
  'runPreview', 'updatePreview', 'requestWake', 'Notification',
  'window.Capacitor', 'ForegroundWake', 'AudioFocus', 'PredictiveBack',
  '__HYBRID_BACK__', 'debugEnabled', 'hidden = !debugEnabled'])
  check(main.includes(k), `main ${k}`);

// 工程接线
for (const k of ['deploy-pages.yml', 'build-apk.yml'])
  check(has('.github/workflows/' + k), `workflow ${k}`);
const dp = read('.github/workflows/deploy-pages.yml');
for (const k of ['_site', 'upload-pages-artifact', 'deploy-pages',
                 'verify-audio-loop.mjs', 'verify-audio-spectrum.mjs'])
  check(dp.includes(k), `pages ${k}`);
check(read('scripts/assemble-site.py').includes("JSDIR.glob('*.js')"),
  '装配脚本覆盖全部 js（含 timer-worker.js）');
const ba = read('.github/workflows/build-apk.yml');
for (const k of ['cap add android', 'cap sync android', 'assembleDebug',
  'upload-artifact', 'hybrid-app-plugin', 'timer-worker.js'])
  check(ba.includes(k), `apk ${k}`);
for (const f of ['package.json', 'capacitor.config.json', 'README.md', '.gitignore'])
  check(has(f), `工程 ${f}`);

// 纪律：不留 TODO / 不铺形状库背景 / 不伪装离线
const all = FILES.map(read).join('\n');
check(!/\/\/\s*TODO|\/\*\s*TODO/.test(all), '无 TODO 占位');
check(!all.includes('MaterialShapes'), '无 35 形状库搬运');
check(read('README.md').includes('在线壳'), 'README 如实写明 APK 在线壳');
check(has('scripts/verify-scheduler.mjs'), '状态机数值测试存在');
check(read('.github/workflows/deploy-pages.yml').includes('verify-scheduler.mjs'), 'Pages CI 跑状态机测试');

console.log(`\n  ${ok.length} 项 / 失败 ${bad.length}`);
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); process.exit(1); }
console.log('  ✅ 目录 / 外联 / 状态机 / 音频 / 视觉 / 统计 / 纪律 / 工程接线 全绿');
