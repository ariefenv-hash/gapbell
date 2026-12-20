/**
 * GapBell · 间隔铃 —— 模块胶水层。
 *
 * 动态 title、隐藏随机倒计时、快捷键、10 秒微休息预览、
 * Wake Lock / Notification / Capacitor 原生插件能力探测。
 */

import { Scheduler, State, PRESETS } from './scheduler.js';
import { AudioEngine } from './audio.js';
import { Vfx } from './vfx.js';
import { Stats } from './stats.js';

const $ = (id) => document.getElementById(id);
const MIN = 60_000;
const dom = {
  app: $('app'), tabs: $('preset-tabs'),
  stateLabel: $('state-label'), clock: $('clock'), caption: $('clock-caption'),
  dots: $('dots'), debugLine: $('debug-line'), debugNext: $('debug-next'),
  btnStart: $('btn-start'), btnReset: $('btn-reset'), btnPreview: $('btn-preview'),
  btnMute: $('btn-mute'), btnStats: $('btn-stats'), btnSettings: $('btn-settings'),
  mixerHead: $('mixer-head'), mixerBody: $('mixer-body'),
  duckToggle: $('duck-toggle'),
  modalSettings: $('modal-settings'), modalStats: $('modal-stats'),
  toast: $('toast'), snack: $('snack'),
  configWarn: $('config-warn'), quickFacts: $('quick-facts'),
  statCards: $('stat-cards'),
};

const audio = new AudioEngine();
const vfx = new Vfx();
const stats = new Stats();
let scheduler;
let worker = null;
let preview = null;
let wakeSentinel = null;
let debugEnabled = false;
let notifyEnabled = false;
let activePreset = 'starter';
let customConfig = null;
let recall = null;

const CP = () => (window.Capacitor && window.Capacitor.Plugins) || {};
const toast = (t) => vfx.toast(dom.toast, t);

/* ---------- Lucide ---------- */
function refreshIcons() {
  const L = window.lucide;
  if (L && typeof L.createIcons === 'function') {
    try { L.createIcons(); document.body.classList.remove('no-lucide'); return; }
    catch (_) { /* 继续走兜底 */ }
  }
  document.body.classList.add('no-lucide');
}

/* ---------- 触控涟漪：官方 material-web 新版状态层 ----------
 * 回源 ripple.js 的 setupRipple()：触点写入 --ripple-x/y（百分比），
 * 加 .is-press 触发 ripple-press 450ms，MINIMUM_PRESS_MS=225 短点击保底；
 * 键盘触发（click detail===0）不写触点，沿用中心 50%/50%。
 * 老版 `.ripple-ink` span 扩散已整体退役。
 */
const RIPPLE_PRESS_MS = 225;
const rippleTimers = new WeakMap();
function activateRipple(host, e) {
  if (!host) return;
  if (e) {
    const r = host.getBoundingClientRect();
    if (r.width && r.height) {
      host.style.setProperty('--ripple-x', ((e.clientX - r.left) / r.width * 100) + '%');
      host.style.setProperty('--ripple-y', ((e.clientY - r.top) / r.height * 100) + '%');
    }
  } else {
    host.style.removeProperty('--ripple-x');
    host.style.removeProperty('--ripple-y');
  }
  // 已在按压中则重启 press 动画（同 setupRipple 取消并重播）
  if (host.classList.contains('is-press')) {
    const a = host.getAnimations().find((x) => x.animationName === 'ripple-press');
    if (a) { a.cancel(); a.play(); }
  }
  host.classList.add('is-press');
  clearTimeout(rippleTimers.get(host));
  rippleTimers.set(host, setTimeout(() => host.classList.remove('is-press'), RIPPLE_PRESS_MS));
}
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (!e.target.closest) return;
  // 开关：状态层落在 52×32 轨道内，由轨道圆角裁剪，不铺满整行
  const row = e.target.closest('.switch-row');
  if (row) { activateRipple(row.querySelector('.switch-track'), e); return; }
  const b = e.target.closest('.ripple');
  if (b) activateRipple(b, e);
});
// 键盘/无障碍点击：detail===0 表示非指针触发，涟漪从中心起
document.addEventListener('click', (e) => {
  if (e.detail !== 0 || !e.target.closest) return;
  const row = e.target.closest('.switch-row');
  if (row) { activateRipple(row.querySelector('.switch-track'), null); return; }
  const b = e.target.closest('.ripple');
  if (b) activateRipple(b, null);
});

/* ---------- 原生能力（Wake Lock / Notification / Capacitor 插件） ---------- */
async function requestWake() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    if (wakeSentinel && !wakeSentinel.released) return;
    wakeSentinel = await navigator.wakeLock.request('screen');
    wakeSentinel.addEventListener('release', () => { wakeSentinel = null; });
  } catch (_) { wakeSentinel = null; }
}
function releaseWake() {
  if (wakeSentinel && !wakeSentinel.released) {
    wakeSentinel.release().catch(() => {});
  }
  wakeSentinel = null;
}

async function nativeStart() {
  const p = CP();
  try { await p.ForegroundWake?.start({ heartbeatMs: 1000, title: '专注进行中', text: '间隔铃计时保持中 · 点按返回应用', keepScreenOn: false }); } catch (_) { /* 浏览器下降级 */ }
  try { await p.AudioFocus?.request({ usage: 'media', contentType: 'music', willPauseWhenDucked: false }); } catch (_) { /* 同上 */ }
  await requestWake();
}
function nativeStop() {
  const p = CP();
  try { p.ForegroundWake?.stop(); } catch (_) { /* noop */ }
  try { p.AudioFocus?.abandon(); } catch (_) { /* noop */ }
  releaseWake();
}
async function notify(title, body) {
  if (!notifyEnabled) return;
  const p = CP();
  if (p.LocalNotifications) {
    try {
      await p.LocalNotifications.schedule({ notifications: [{ id: Date.now() % 100000, title, body, schedule: { at: new Date(Date.now() + 500) } }] });
      return;
    } catch (_) { /* 回退网页通知 */ }
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body }); } catch (_) { /* noop */ }
  }
}

/* ---------- 渲染 ---------- */
function render(snap) {
  const s = snap.state;
  const labelMap = {
    IDLE: '准备开始', FOCUS: '专注中', MICRO_BREAK: '闭眼重放',
    LONG_BREAK: '大休息', PAUSED: '已暂停',
  };
  const captionMap = {
    IDLE: '一段安静的专注，随时会被温柔地打断',
    FOCUS: '不盯着下一次提示 —— 随机，才是重点',
    MICRO_BREAK: '闭上眼睛，什么都别看',
    LONG_BREAK: '起身走走，喝口水，别看屏幕',
    PAUSED: '时间已冻结，回来时无缝续接',
  };
  dom.stateLabel.textContent = labelMap[s] || s;
  dom.caption.textContent = captionMap[s] || '';

  const [m, sec] = snap.clockText.split(':');
  if (s === State.MICRO_BREAK) {
    dom.clock.innerHTML = `<span class="clock-num">${snap.clockText}</span><span class="clock-sep"></span>`;
  } else if (sec !== undefined) {
    dom.clock.innerHTML = `<span class="clock-num">${m}</span><span class="clock-sep">:</span><span class="clock-num">${sec}</span>`;
  }

  const n = Math.min(snap.microCount, 12);
  let dots = '';
  for (let i = 0; i < n; i++) dots += '<span class="dot is-done"></span>';
  if (snap.microCount > 12) dots += `<span class="ch-val">+${snap.microCount - 12}</span>`;
  dom.dots.innerHTML = dots;

  dom.debugLine.hidden = !debugEnabled;
  if (debugEnabled) {
    dom.debugNext.textContent = snap.nextDelayRemainingMs >= 0
      ? (snap.nextDelayRemainingMs / 1000).toFixed(1) + 's'
      : '本轮不再触发';
  }

  const btn = dom.btnStart;
  const icon = s === State.FOCUS ? 'pause' : 'play';
  const text = s === State.FOCUS ? '暂停'
    : s === State.PAUSED ? '继续'
    : s === State.IDLE ? '开始' : '暂停';
  btn.querySelector('span').textContent = text;
  btn.setAttribute('aria-label', text + '专注');
  const i = btn.querySelector('i');
  if (i) { i.setAttribute('data-lucide', icon); refreshIcons(); }

  document.title = s === State.FOCUS ? `◉ ${snap.clockText} · 专注中`
    : s === State.MICRO_BREAK ? `☾ ${snap.clockText}s · 闭眼重放`
    : s === State.LONG_BREAK ? `☕ ${snap.clockText} · 大休息`
    : s === State.PAUSED ? `⏸ ${snap.clockText} · 已暂停`
    : 'GapBell · 间隔铃';

  if (s === State.MICRO_BREAK) vfx.updateMicro(snap.microRemainingMs, snap.phaseTotalMs);
}

/* ---------- 状态机事件 ---------- */
const hooks = {
  onTick: render,
  onState: (prev, next) => { if (prev !== next) vfx.transitionState(next); },
  onFocusStart: () => {
    audio.cleanupCues();
    audio.duck(false);
    nativeStart();
    notify('专注开始', '随机提示会在你没防备时轻轻响起');
  },
  onMicroStart: (snap) => {
    audio.playBreakStart();
    audio.duck(true);
    vfx.showMicroBreak(snap.config.microBreakMs / 1000);
  },
  onMicroEnd: () => {
    audio.duck(false);
    audio.playBreakEnd();
    vfx.hideMicroBreak();
  },
  onRecallPrompt: () => { if (recall) recall.prompt(); },
  onSessionComplete: (snap) => {
    audio.cleanupCues();
    audio.playSessionComplete();
    const entry = stats.recordSession(snap);
    notify('一轮结束', `专注 ${entry.focusMinutes} 分钟 · 起身大休息`);
  },
  onLongStart: () => { releaseWake(); },
  onLongEnd: () => { nativeStop(); toast('本轮完成，随时可以再来一段'); },
  onSkipLast: (reason) => { if (reason === 'too-close' || reason === 'no-room') dom.debugNext.dataset.skip = reason; },
  onConfigInvalid: (reason) => { dom.configWarn.textContent = reason; dom.configWarn.hidden = false; },
};

scheduler = new Scheduler(hooks);
audio.setDuckEnabled(true);

/* ---------- Worker 心跳 ---------- */
function startWorker() {
  try {
    worker = new Worker(new URL('./timer-worker.js', import.meta.url));
    worker.onmessage = (e) => {
      const d = e.data || {};
      if (d.type !== 'tick') return;
      scheduler.tick(d.now);
      if (preview) updatePreview(d.now);
    };
    worker.onerror = () => {
      // Worker 不可用时退回主线程 200ms 心跳，调度逻辑不变
      setInterval(() => { scheduler.tick(Date.now()); if (preview) updatePreview(Date.now()); }, 200);
    };
  } catch (_) {
    setInterval(() => { scheduler.tick(Date.now()); if (preview) updatePreview(Date.now()); }, 200);
  }
}

/* ---------- 体验一次 10s 微休息（独立预览，不碰状态机时间戳） ---------- */
function runPreview() {
  if (preview) { toast('预览正在进行中'); return; }
  if (scheduler.state === State.MICRO_BREAK) { toast('已经在微休息里了'); return; }
  let resumeAfter = false;
  if (scheduler.state === State.FOCUS || scheduler.state === State.LONG_BREAK) {
    scheduler.pause(Date.now());
    resumeAfter = true;
  }
  audio.unlock().then(() => {
    audio.playBreakStart();
    audio.duck(true);
  });
  const total = scheduler.config.microBreakMs;
  vfx.showMicroBreak(total / 1000);
  preview = { endsAt: Date.now() + total, total, resumeAfter };
  toast('体验模式 · 不影响本轮计时');
}
function updatePreview(now) {
  const left = preview.endsAt - now;
  vfx.updateMicro(Math.max(0, left), preview.total);
  if (left > 0) return;
  audio.duck(false);
  audio.playBreakEnd();
  vfx.hideMicroBreak();
  if (preview.resumeAfter) scheduler.resume(Date.now());
  preview = null;
  if (recall) recall.prompt();
}

/* ---------- 控制按钮 ---------- */
dom.btnStart.addEventListener('click', () => {
  audio.unlock();
  const s = scheduler.state;
  if (s === State.IDLE) scheduler.start(Date.now());
  else if (s === State.PAUSED) scheduler.resume(Date.now());
  else scheduler.pause(Date.now());
});
dom.btnReset.addEventListener('click', () => {
  if (preview) { audio.duck(false); vfx.hideMicroBreak(); preview = null; }
  nativeStop();
  audio.cleanupCues();
  audio.duck(false);
  scheduler.reset(Date.now());
  toast('已重置本轮');
});
dom.btnPreview.addEventListener('click', runPreview);

/* ---------- M3E Slider 视图 ----------
 * 原生 <input type=range> 保留键盘/a11y/触摸命中，只作为透明交互层；
 * 轨道、断口、stop、thumb、涟漪由 DOM 视图按 MDC 1.14.0 真源几何绘制。
 * 真源：slider/styles.xml（Widget.Material3.Slider）、slider/dimens.xml、BaseSlider.java。
 *   trackSidePadding=16dp / trackHeight=16dp / thumb 4×44dp /
 *   thumbTrackGapSize=6dp / trackInsideCornerSize=2dp / trackStopIndicatorSize=4dp
 *
 * 第 15 轮（用户裁决）：离散刻度**必须保留**，且首尾两点要收进轨道内。
 *   - tickRadiusActive/Inactive=@null 是 Widget.Material3.Slider 的**样式默认值**，
 *     不是禁令：BaseSlider.drawTicks() 在应用显式指定 tick 半径时启用，
 *     真源另有 tickColorActive/Inactive 与 mtrl_slider_tick_min_spacing=8dp。
 *     本工具按用户产品语义**显式启用**该能力：点阵与 step 一一对应，
 *     表达「固定段 / 离散档位」，区别于无级连续调节。第 14 轮误把
 *     「默认关闭」当成「不该有」而全删，是上一类根因的反向翻车。
 *   - 第 12 轮的真实 UI 缺陷是**两端点越界**：cx=0 与 cx=trackW 的 r=2 圆，
 *     各有一半落在 16dp 高全圆角轨道之外；用户原话「两端的那个点，它超出了
 *     滑块的底层的区域」。本轮把点阵坐标内缩到 [r, trackW-r]，并修
 *     .sl-stop 同款越界，中间段完整保留。
 *   - 真源 maybeDrawStopIndicator() 仍保留：仅 value<max 时末端 1 个 4dp 点；
 *     与末端 tick 重叠时由 stop 表达、跳过该 tick，避免两点叠一起。
 */
const sliderViews = new Map();
const SL = { side: 16, gap: 6, thumb: 4, track: 16 };

function paintSlider(el) {
  const v = sliderViews.get(el);
  if (!v) return;
  const { shell, ticksHolder, stop } = v;
  const trackW = Math.max(1, shell.clientWidth - SL.side * 2);
  const min = Number(el.min), max = Number(el.max), val = Number(el.value);
  const ratio = max > min ? (val - min) / (max - min) : 0;
  const fill = ratio * trackW;
  shell.style.setProperty('--fill', fill + 'px');

  const cs = getComputedStyle(shell);
  const onPrimary = cs.getPropertyValue('--md-sys-color-on-primary').trim() || '#2a1e0e';
  const onSecondary = cs.getPropertyValue('--md-sys-color-on-secondary-container').trim() || '#d6dbea';
  const overlap = SL.gap + SL.thumb / 2; // isOverlappingThumb 的 ±8dp 阈值
  const stopVisible = val < max && Math.abs(trackW - fill) > overlap;
  stop.hidden = !stopVisible; // maybeDrawStopIndicator(): 仅 value<max 时末端一点

  // 显式启用 drawTicks()：按 step 推导固定段，坐标内缩进轨道圆角内。
  // r=2（4dp，同 trackStopIndicatorSize）为应用层指定的 tick 半径；
  // 内缩 inset=r 保证首尾圆完整落在 [0, trackW] 的 16dp 全圆角轨道内。
  const R = 2, inset = R;
  const span = Math.max(0, trackW - 2 * inset);
  const step = Math.max(1, Number(el.step) || 1);
  const count = Math.floor((max - min) / step) + 1;
  // 真源 mtrl_slider_tick_min_spacing=8dp：过密时抽稀，避免连成实线
  const spacing = count > 1 ? span / (count - 1) : span;
  const stride = spacing > 0 ? Math.max(1, Math.ceil(8 / spacing)) : 1;
  let marks = '';
  for (let i = 0; i < count; i += stride) {
    const x = count > 1 ? inset + (i / (count - 1)) * span : trackW / 2;
    if (Math.abs(x - fill) <= overlap) continue;             // 跳过 thumb 附近
    if (stopVisible && Math.abs(x - (trackW - 2)) <= 4) continue; // 末端由 stop 表达
    const c = x < fill ? onPrimary : onSecondary;            // tickColorActive / Inactive
    marks += `<circle cx="${x.toFixed(2)}" cy="8" r="${R}" fill="${c}"/>`;
  }
  ticksHolder.style.width = trackW + 'px';
  ticksHolder.innerHTML = `<svg width="${trackW}" height="16" viewBox="0 0 ${trackW} 16" aria-hidden="true">${marks}</svg>`;
}

function mountSliders() {
  document.querySelectorAll('input.slider').forEach((el) => {
    const shell = document.createElement('div');
    shell.className = 'slider-shell';
    el.parentNode.insertBefore(shell, el);
    shell.appendChild(el);
    const make = (cls) => {
      const n = document.createElement('span');
      n.className = cls; shell.appendChild(n); return n;
    };
    make('sl-track sl-track-active');
    make('sl-track sl-track-inactive');
    const ticksHolder = make('sl-ticks');
    const stop = make('sl-stop');
    make('sl-thumb');
    const view = { el, shell, ticksHolder, stop };
    sliderViews.set(el, view);

    // 按压反馈：只让竖柄等比缩小（CSS scaleY(.88)），不叠加周边涟漪
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      shell.classList.add('is-pressed');
    });
    el.addEventListener('pointerup', () => shell.classList.remove('is-pressed'));
    el.addEventListener('pointercancel', () => shell.classList.remove('is-pressed'));
    el.addEventListener('blur', () => shell.classList.remove('is-pressed'));
    paintSlider(el);
  });
  const repaint = () => { for (const el of sliderViews.keys()) paintSlider(el); };
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(repaint);
    for (const { shell } of sliderViews.values()) ro.observe(shell);
  } else window.addEventListener('resize', repaint);
}

/* ---------- 预设 / 设置 ---------- */
function fillSlider(id, value) {
  const el = $(id);
  el.value = value;
  // 保留百分比口径供旧断言/调试读取；视图实际用 paintSlider 计算的 px
  el.style.setProperty('--fill', ((value - el.min) / (el.max - el.min) * 100) + '%');
  paintSlider(el);
}
function syncSlidersFromConfig(cfg) {
  fillSlider('set-focus', Math.round(cfg.focusMs / MIN));
  fillSlider('set-min', Math.round(cfg.minIntervalMs / MIN));
  fillSlider('set-max', Math.round(cfg.maxIntervalMs / MIN));
  fillSlider('set-micro', Math.round(cfg.microBreakMs / 1000));
  fillSlider('set-long', Math.round(cfg.longBreakMs / MIN));
  $('v-focus').textContent = Math.round(cfg.focusMs / MIN) + ' 分钟';
  $('v-min').textContent = Math.round(cfg.minIntervalMs / MIN) + ' 分钟';
  $('v-max').textContent = Math.round(cfg.maxIntervalMs / MIN) + ' 分钟';
  $('v-micro').textContent = Math.round(cfg.microBreakMs / 1000) + ' 秒';
  $('v-long').textContent = Math.round(cfg.longBreakMs / MIN) + ' 分钟';
}
function currentConfigFromSliders() {
  return {
    focusMs: Number($('set-focus').value) * MIN,
    minIntervalMs: Number($('set-min').value) * MIN,
    maxIntervalMs: Number($('set-max').value) * MIN,
    microBreakMs: Number($('set-micro').value) * 1000,
    longBreakMs: Number($('set-long').value) * MIN,
    presetId: 'custom', label: '自定义',
  };
}
function applyConfig(cfg, fromPreset) {
  const ok = scheduler.setConfig(cfg, Date.now());
  if (!ok) return;
  dom.configWarn.hidden = true;
  customConfig = cfg;
  stats.setPrefs({ config: cfg });
  syncSlidersFromConfig(scheduler.config);
  if (!fromPreset) {
    activePreset = 'custom';
    document.querySelectorAll('.preset-tab').forEach((b) => {
      b.classList.remove('is-active'); b.setAttribute('aria-selected', 'false');
    });
  }
  if (scheduler.state !== State.IDLE) toast('配置已存，下一轮生效');
  renderQuickFacts();
}
function selectPreset(id) {
  const p = PRESETS[id];
  if (!p) return;
  activePreset = id;
  customConfig = null;
  document.querySelectorAll('.preset-tab').forEach((b) => {
    const on = b.dataset.preset === id;
    b.classList.toggle('is-active', on); b.setAttribute('aria-selected', String(on));
  });
  applyConfig({ ...p }, true);
  stats.setPrefs({ presetId: id });
  toast(`已切换：${p.label}`);
}
dom.tabs.addEventListener('click', (e) => {
  const b = e.target.closest('.preset-tab');
  if (b) { audio.unlock(); selectPreset(b.dataset.preset); }
});

['set-focus', 'set-min', 'set-max', 'set-micro', 'set-long'].forEach((id) => {
  $(id).addEventListener('input', (e) => {
    fillSlider(id, e.target.value);
    const cfg = currentConfigFromSliders();
    $('v-focus').textContent = Math.round(cfg.focusMs / MIN) + ' 分钟';
    $('v-min').textContent = Math.round(cfg.minIntervalMs / MIN) + ' 分钟';
    $('v-max').textContent = Math.round(cfg.maxIntervalMs / MIN) + ' 分钟';
    $('v-micro').textContent = Math.round(cfg.microBreakMs / 1000) + ' 秒';
    $('v-long').textContent = Math.round(cfg.longBreakMs / MIN) + ' 分钟';
    const min = cfg.minIntervalMs, max = cfg.maxIntervalMs;
    if (min < MIN || min > max) {
      dom.configWarn.textContent = min < MIN ? '随机间隔下限不得小于 60 秒' : '随机间隔下限不得大于上限';
      dom.configWarn.hidden = false;
      return;
    }
    dom.configWarn.hidden = true;
    applyConfig(cfg, false);
  });
});
$('btn-restore').addEventListener('click', () => {
  const id = PRESETS[activePreset] ? activePreset : 'starter';
  selectPreset(id);
  toast('已恢复当前预设');
});

document.querySelectorAll('#timbre-seg .seg-btn').forEach((b) => {
  b.addEventListener('click', () => {
    audio.setTimbre(b.dataset.timbre);
    document.querySelectorAll('#timbre-seg .seg-btn').forEach((x) => x.classList.toggle('is-active', x === b));
    stats.setPrefs({ timbre: b.dataset.timbre });
    toast('音色：' + (b.textContent || b.dataset.timbre));
  });
});
$('btn-try-start').addEventListener('click', () => audio.unlock().then(() => { audio.playBreakStart(); toast('开始音 · 提示闭眼放空'); }));
$('btn-try-end').addEventListener('click', () => audio.unlock().then(() => { audio.playBreakEnd(); toast('结束音 · 提示睁眼回神'); }));

$('set-debug').addEventListener('change', (e) => {
  debugEnabled = e.target.checked;
  stats.setPrefs({ debug: debugEnabled });
  render(scheduler.snapshot(Date.now()));
});
$('set-notify').addEventListener('change', async (e) => {
  notifyEnabled = e.target.checked;
  stats.setPrefs({ notify: notifyEnabled });
  if (notifyEnabled) {
    const p = CP();
    if (p.LocalNotifications) {
      try { const r = await p.LocalNotifications.checkPermissions(); if (r.display !== 'granted') await p.LocalNotifications.requestPermissions(); } catch (_) { /* noop */ }
    } else if ('Notification' in window && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch (_) { /* noop */ }
    }
    toast(notifyEnabled ? '已开启可选通知' : '已关闭通知');
  }
});

function renderQuickFacts() {
  const c = scheduler.config;
  const a = audio.getState();
  dom.quickFacts.innerHTML = [
    `预设 ${c.label} · 专注 ${c.focusMs / MIN}min`,
    `随机 ${c.minIntervalMs / MIN}–${c.maxIntervalMs / MIN}min · 闭眼 ${c.microBreakMs / 1000}s · 大休息 ${c.longBreakMs / MIN}min`,
    `末尾保护：剩余 <=45s 或不足以容纳 delay+闭眼+30s 时跳过`,
    `音频 ${a.ready ? a.ctxState : '未解锁'} · 音色 ${a.timbre} · 闪避 ${a.duckEnabled ? '开' : '关'}`,
  ].join('<br/>');
}

/* ---------- 白噪音抽屉 ---------- */
function toggleMixer() {
  const open = dom.mixerHead.getAttribute('aria-expanded') === 'true';
  dom.mixerHead.setAttribute('aria-expanded', String(!open));
  dom.mixerBody.hidden = open;
}
dom.mixerHead.addEventListener('click', (e) => {
  if (e.target.closest('#btn-mute')) return;
  toggleMixer();
});
dom.mixerHead.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.code === 'Space') { e.preventDefault(); toggleMixer(); }
});
[['rain', 'sl-rain', 'val-rain'], ['pink', 'sl-pink', 'val-pink'], ['brown', 'sl-brown', 'val-brown']].forEach(([ch, sid, vid]) => {
  const sl = $(sid);
  const upd = () => {
    const v = Number(sl.value);
    fillSlider(sid, v);
    $(vid).textContent = v + '%';
    audio.unlock().then(() => audio.setChannelVolume(ch, v / 100));
    stats.setPrefs({ ['vol-' + ch]: v });
  };
  sl.addEventListener('input', upd);
  sl.addEventListener('change', upd);
});
dom.duckToggle.addEventListener('change', (e) => {
  audio.setDuckEnabled(e.target.checked);
  stats.setPrefs({ duck: e.target.checked });
  toast(e.target.checked ? '微休息时白噪音将自动安静 10 秒' : '已关闭自动闪避');
});
dom.btnMute.addEventListener('click', () => {
  audio.unlock();
  const on = audio.setMuted(!audio.getState().muted);
  dom.btnMute.classList.toggle('is-muted', on);
  dom.btnMute.setAttribute('aria-pressed', String(on));
  const i = dom.btnMute.querySelector('i');
  if (i) { i.setAttribute('data-lucide', on ? 'volume-x' : 'volume-2'); refreshIcons(); }
  toast(on ? '已静音' : '已恢复声音');
});

/* ---------- 弹窗 ---------- */
function openModal(m) {
  audio.unlock();
  if (m === dom.modalStats) { stats.renderCards(dom.statCards); stats.renderCharts(); }
  else renderQuickFacts();
  vfx.openModal(m);
}
function closeModal(m) {
  vfx.closeModal(m);
  if (m === dom.modalStats) stats.destroyCharts();
}
function anyModalOpen() {
  return !dom.modalSettings.hidden || !dom.modalStats.hidden;
}
dom.btnSettings.addEventListener('click', () => openModal(dom.modalSettings));
dom.btnStats.addEventListener('click', () => openModal(dom.modalStats));
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.closest('.modal'))));
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModal(m); }));

/* ---------- 快捷键 ---------- */
document.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  const typing = tag === 'INPUT' || tag === 'TEXTAREA';
  if (e.key === 'Escape') {
    if (anyModalOpen()) { closeModal(!dom.modalSettings.hidden ? dom.modalSettings : dom.modalStats); e.preventDefault(); }
    else if (dom.mixerHead.getAttribute('aria-expanded') === 'true') {
      dom.mixerHead.setAttribute('aria-expanded', 'false'); dom.mixerBody.hidden = true;
    }
    return;
  }
  if (typing || anyModalOpen()) return;
  if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); dom.btnStart.click(); }
  else if (e.key === 'm' || e.key === 'M') { dom.btnMute.click(); }
  else if (e.key === '1' || e.key === '2') {
    if (recall) recall.record(e.key === '1' ? 'flow' : 'wander');
    toast(e.key === '1' ? '已记：刚才在心流' : '已记：刚才走神了');
  }
});

/* ---------- Capacitor 预测式返回（体验增强，不造第二份桥） ---------- */
function installNativeBack() {
  const p = CP();
  window.__HYBRID_BACK__ = () => {
    if (anyModalOpen()) {
      closeModal(!dom.modalSettings.hidden ? dom.modalSettings : dom.modalStats);
      return true;
    }
    if (dom.mixerHead.getAttribute('aria-expanded') === 'true') {
      dom.mixerHead.setAttribute('aria-expanded', 'false'); dom.mixerBody.hidden = true;
      return true;
    }
    // 暗场微休息不可打断：Web 消费手势但不关闭，绝不返回 false 交还原生
    if (scheduler.state === State.MICRO_BREAK || preview) return true;
    return false;
  };
  const PB = p.PredictiveBack;
  if (!PB || typeof PB.isAvailable !== 'function') return;
  PB.isAvailable().then((cap) => {
    if (!cap || !cap.available || typeof PB.start !== 'function') return;
    PB.start().catch(() => {});
    if (typeof PB.addListener === 'function') {
      PB.addListener('backProgressed', (ev) => {
        // 系统已用 BackProgressAnimator 弹簧平滑 progress，网页侧不再缓动
        const p2 = Math.min(1, Math.max(0, ev && ev.progress ? ev.progress : 0));
        if (dom.mixerBody && !dom.mixerBody.hidden) {
          dom.mixerBody.style.transform = `scale(${1 - 0.05 * p2})`;
          dom.mixerBody.style.opacity = String(1 - 0.15 * p2);
        }
      });
      PB.addListener('backCancelled', () => {
        if (dom.mixerBody) { dom.mixerBody.style.transform = ''; dom.mixerBody.style.opacity = ''; }
      });
      PB.addListener('backInvoked', () => {
        if (dom.mixerBody) { dom.mixerBody.style.transform = ''; dom.mixerBody.style.opacity = ''; }
      });
    }
  }).catch(() => {});
}

/* ---------- 偏好恢复 ---------- */
function restorePrefs() {
  const p = stats.getPrefs();
  const cfg = p.config && PRESETS[p.presetId] ? { ...PRESETS[p.presetId] } : (p.config || { ...PRESETS.starter });
  scheduler.setConfig(cfg, Date.now());
  activePreset = p.presetId && (PRESETS[p.presetId] || p.presetId === 'custom') ? p.presetId : 'starter';
  customConfig = activePreset === 'custom' ? cfg : null;
  document.querySelectorAll('.preset-tab').forEach((b) => {
    const on = b.dataset.preset === activePreset;
    b.classList.toggle('is-active', on); b.setAttribute('aria-selected', String(on));
  });
  syncSlidersFromConfig(scheduler.config);

  if (p.timbre) {
    audio.setTimbre(p.timbre);
    document.querySelectorAll('#timbre-seg .seg-btn').forEach((x) => x.classList.toggle('is-active', x.dataset.timbre === p.timbre));
  }
  debugEnabled = !!p.debug; $('set-debug').checked = debugEnabled;
  notifyEnabled = !!p.notify; $('set-notify').checked = notifyEnabled;
  if (typeof p.duck === 'boolean') { dom.duckToggle.checked = p.duck; audio.setDuckEnabled(p.duck); }
  [['rain', 'sl-rain', 'val-rain'], ['pink', 'sl-pink', 'val-pink'], ['brown', 'sl-brown', 'val-brown']].forEach(([ch, sid, vid]) => {
    const v = p['vol-' + ch];
    if (typeof v === 'number') {
      fillSlider(sid, v); $(vid).textContent = v + '%';
      audio.volumes[ch] = v / 100;
    } else fillSlider(sid, Number($(sid).value));
  });
  renderQuickFacts();
}

/* ---------- 启动 ---------- */
document.querySelectorAll('.switch-track').forEach((t) => t.classList.add('ripple'));
mountSliders();  // 必须先于 restorePrefs()/fillSlider()，否则视图还没挂上
recall = stats.bindRecallPrompt(dom.snack, (kind) => {
  scheduler.recordRecall(kind);
  toast(kind === 'flow' ? '已记：刚才在心流' : '已记：刚才走神了');
});
restorePrefs();
refreshIcons();
installNativeBack();
startWorker();
render(scheduler.snapshot(Date.now()));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && scheduler.state === State.FOCUS) requestWake();
});
window.addEventListener('pagehide', () => nativeStop());

/* 只读调试出口：不在 UI 显示任何随机倒计时，供 console / 自动化核验使用 */
window.__GAPBELL_DEBUG__ = Object.freeze({
  scheduler, audio, vfx, stats,
  get preview() { return preview; },
  get debugEnabled() { return debugEnabled; },
});
