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
const CSS_TEXT = read('css/custom.css');
check(!CSS_TEXT.includes('width: 6px; height: 2px'), '不再有各自旋转的断笔线段');
check(!CSS_TEXT.includes('.switch-icon::before'), '勾叉不靠伪元素矩形拼');

const css = read('css/custom.css');
for (const k of ['--md-sys-color-', 'backdrop-filter', 'prefers-reduced-motion',
  'font-variant-numeric: tabular-nums', 'clip-path: polygon', 'ripple-ink',
  'min-height: 44px', '100dvh', '::-webkit-slider-thumb', 'linear-gradient(to right'])
  check(css.includes(k), `custom.css ${k}`);
check(!css.includes('@keyframes orb'), 'custom.css 不藏逐帧形变');

// 纪律 1：Switch 手柄必须正圆等比，不得改 width 拉伸成椭圆；两态要有勾叉
for (const k of ['width: 52px; height: 32px', 'width: 32px; height: 32px',
                 'transform: translateX(0) scale(.75)', 'transform: translateX(20px) scale(1)',
                 '.switch-icon', 'mtrl_switch_thumb_size=32dp',
                 'mtrl_switch_thumb_icon_size=16dp'])
  check(css.includes(k), `M3E Switch 令牌 ${k}`);
check(!/switch-track::after[^}]*width:\s*20px/.test(css.replace(/\n/g,'')), 'Switch 手柄不靠改 width 拉伸');

// 纪律 2：Slider 必须 M3E 16dp 粗轨道 + 4×44dp 细竖条手柄，不是原生换皮
for (const k of ['height: 16px; border-radius: 8px', 'width: 4px; height: 44px',
                 'margin-top: -14px', 'stop_indicator_size=4dp',
                 'active_handle_width=4dp / _height=44dp', '--md-sys-color-secondary-container'])
  check(css.includes(k), `M3E Slider 令牌 ${k}`);
check(!css.includes('width: 18px; height: 18px; margin-top: -6.5px'), '不再用默认圆点滑块');

// 纪律 3：扁平化，去拟物高光
check(css.includes('--scrim: #080a0f'), '暗场完全不透明，不透出主界面');
check(!css.includes('radial-gradient(circle, rgba(232,184,119,.10)'), 'halo 无球面径向渐变');
check(!css.includes('box-shadow: 0 0 60px'), 'halo-core 无发光高光');
check(!css.includes('box-shadow: 0 0 14px'), 'brand-mark 无发光高光');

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
for (const k of ['_site', 'upload-pages-artifact', 'deploy-pages', 'timer-worker.js',
                 'verify-audio-loop.mjs'])
  check(dp.includes(k), `pages ${k}`);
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
