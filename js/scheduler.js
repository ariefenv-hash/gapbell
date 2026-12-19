/**
 * GapBell 核心状态机与随机调度器。
 *
 * 时间一律用 Date.now() 绝对时间戳差值，绝不用「秒数递减」累加。
 * 暂停时冻结「主倒计时」与「下一次随机触发的剩余毫秒数」，恢复无缝续接。
 * 随机触发：nextDelay = min + random()*(max-min)，并做末尾保护。
 */

export const State = Object.freeze({
  IDLE: 'IDLE',
  FOCUS: 'FOCUS',
  MICRO_BREAK: 'MICRO_BREAK',
  LONG_BREAK: 'LONG_BREAK',
  PAUSED: 'PAUSED',
});

const MIN = 60_000;
const TAIL_GUARD_MS = 45_000;      // 主计时剩余 <= 45s 时不再响铃
const TAIL_BUFFER_MS = 30_000;     // 还需容纳 delay + microBreak + 30s 缓冲

function preset(id, label, focusMin, minMin, maxMin, microSec, longMin) {
  return Object.freeze({
    presetId: id,
    label,
    focusMs: focusMin * MIN,
    minIntervalMs: minMin * MIN,
    maxIntervalMs: maxMin * MIN,
    microBreakMs: microSec * 1000,
    longBreakMs: longMin * MIN,
  });
}

export const PRESETS = Object.freeze({
  starter: preset('starter', '入门', 30, 5, 8, 10, 5),
  classic: preset('classic', '经典心流', 50, 3, 5, 10, 10),
  ultradian: preset('ultradian', '90/20 超昼夜', 90, 3, 5, 10, 20),
});

export function validateConfig(cfg) {
  if (!cfg) return { ok: false, reason: '配置为空' };
  if (cfg.minIntervalMs < MIN) return { ok: false, reason: '随机间隔下限不得小于 60 秒' };
  if (cfg.minIntervalMs > cfg.maxIntervalMs) return { ok: false, reason: '随机间隔下限不得大于上限' };
  if (cfg.focusMs < 2 * MIN) return { ok: false, reason: '专注时长至少 2 分钟' };
  if (cfg.microBreakMs < 5_000) return { ok: false, reason: '闭眼微休息至少 5 秒' };
  if (cfg.longBreakMs < MIN) return { ok: false, reason: '大休息至少 1 分钟' };
  return { ok: true, reason: '' };
}

/** 可变间隔强化：均匀分布，不取固定值、不取次数均值。 */
export function nextDelayMs(cfg, rng = Math.random) {
  return cfg.minIntervalMs + rng() * (cfg.maxIntervalMs - cfg.minIntervalMs);
}

const clamp0 = (v) => (v > 0 ? v : 0);

function mmss(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

export class Scheduler {
  /** @param {object} hooks 事件回调集合，全部可选 */
  constructor(hooks = {}) {
    this.hooks = hooks;
    /** 可注入随机源，供确定性核验；生产恒为 Math.random。 */
    this.rng = Math.random;
    this.config = { ...PRESETS.starter };
    this.reset();
  }

  reset(now = Date.now()) {
    this.state = State.IDLE;
    this.resumeState = null;
    this.phaseEndsAt = 0;
    // 主计时终点独立保存：微休息 / 大休息只改 phaseEndsAt，不覆盖它
    this.focusEndsAt = 0;
    this.phaseTotalMs = this.config.focusMs;
    this.nextDelayAt = 0;
    this.frozenPhaseMs = 0;
    this.frozenDelayMs = -1;
    this.microCount = 0;
    this.flowCount = 0;
    this.wanderCount = 0;
    this.sessionStartedAt = 0;
    this.focusElapsedMs = 0;
    this.focusSegmentStart = 0;
    this.lastSkipReason = '';
    this._emit('onState', State.IDLE, State.IDLE, this.snapshot(now));
  }

  _emit(name, ...args) {
    const fn = this.hooks[name];
    if (typeof fn === 'function') fn(...args);
  }

  setRng(fn) { if (typeof fn === 'function') this.rng = fn; return this.rng; }

  /** 更新配置；仅在 IDLE 时允许改动计时几何（运行中改动会在下一轮生效）。 */
  setConfig(next, now = Date.now()) {
    const cfg = { ...this.config, ...next };
    const v = validateConfig(cfg);
    if (!v.ok) { this._emit('onConfigInvalid', v.reason, cfg); return false; }
    const wasIdle = this.state === State.IDLE;
    this.config = cfg;
    if (wasIdle) {
      this.phaseTotalMs = cfg.focusMs;
      this._emit('onConfig', cfg, this.snapshot(now));
      this._emit('onTick', this.snapshot(now));
    }
    return true;
  }

  start(now = Date.now()) {
    if (this.state !== State.IDLE) return false;
    this._prev = State.IDLE;
    this.sessionStartedAt = now;
    this.focusElapsedMs = 0;
    this.microCount = 0;
    this.flowCount = 0;
    this.wanderCount = 0;
    this.lastSkipReason = '';
    this.phaseTotalMs = this.config.focusMs;
    this.focusEndsAt = now + this.config.focusMs;
    this.phaseEndsAt = this.focusEndsAt;
    this.focusSegmentStart = now;
    this.state = State.FOCUS;
    this.scheduleNextDelay(now);
    this._emit('onState', State.IDLE, State.FOCUS, this.snapshot(now));
    this._emit('onFocusStart', this.snapshot(now));
    return true;
  }

  /** 末尾保护：主计时太短或不足以容纳 delay + microBreak + 30s 时跳过最后一次。 */
  scheduleNextDelay(now = Date.now(), rng = this.rng) {
    const delay = nextDelayMs(this.config, rng);
    const remain = clamp0(this.phaseEndsAt - now);
    if (remain <= TAIL_GUARD_MS) {
      this.nextDelayAt = 0;
      this.lastSkipReason = 'too-close';
      this._emit('onSkipLast', 'too-close', this.snapshot(now));
      return 0;
    }
    if (remain < delay + this.config.microBreakMs + TAIL_BUFFER_MS) {
      this.nextDelayAt = 0;
      this.lastSkipReason = 'no-room';
      this._emit('onSkipLast', 'no-room', this.snapshot(now));
      return 0;
    }
    this.nextDelayAt = now + delay;
    this.lastSkipReason = '';
    return delay;
  }

  pause(now = Date.now()) {
    if (this.state === State.IDLE || this.state === State.PAUSED) return false;
    const prev = this.state;
    this.frozenPhaseMs = clamp0(this.phaseEndsAt - now);
    this.frozenDelayMs = this.nextDelayAt > 0 ? clamp0(this.nextDelayAt - now) : -1;
    if (this.state === State.FOCUS) {
      this.focusElapsedMs += clamp0(now - this.focusSegmentStart);
    }
    this.resumeState = prev;
    this._prev = prev;
    this.state = State.PAUSED;
    this._emit('onState', prev, State.PAUSED, this.snapshot(now));
    return true;
  }

  resume(now = Date.now()) {
    if (this.state !== State.PAUSED) return false;
    const prev = this.resumeState || State.FOCUS;
    this.phaseEndsAt = now + this.frozenPhaseMs;
    if (prev === State.FOCUS) this.focusEndsAt = this.phaseEndsAt;
    this.nextDelayAt = this.frozenDelayMs >= 0 ? now + this.frozenDelayMs : 0;
    if (prev === State.FOCUS) this.focusSegmentStart = now;
    this.state = prev;
    this.resumeState = null;
    this.frozenDelayMs = -1;
    this._emit('onState', State.PAUSED, prev, this.snapshot(now));
    return true;
  }

  /** 供主循环调用；返回当前快照。跨边界时用 while 一次性对齐，不补放旧响铃。 */
  tick(now = Date.now()) {
    if (this.state === State.IDLE || this.state === State.PAUSED) {
      const snap = this.snapshot(now);
      this._emit('onTick', snap);
      return snap;
    }

    let guard = 0;
    while (guard++ < 8) {
      if (this.state === State.FOCUS) {
        if (now >= this.phaseEndsAt) {
          this.focusElapsedMs += clamp0(this.phaseEndsAt - this.focusSegmentStart);
          this.nextDelayAt = 0;
          const prev = State.FOCUS;
          this._prev = prev;
          this.phaseTotalMs = this.config.longBreakMs;
          this.phaseEndsAt = now + this.config.longBreakMs;
          this.state = State.LONG_BREAK;
          this._emit('onSessionComplete', this.snapshot(now));
          this._emit('onState', prev, State.LONG_BREAK, this.snapshot(now));
          this._emit('onLongStart', this.snapshot(now));
          continue;
        }
        if (this.nextDelayAt > 0 && now >= this.nextDelayAt) {
          this.focusElapsedMs += clamp0(this.nextDelayAt - this.focusSegmentStart);
          this.nextDelayAt = 0;
          const prev = State.FOCUS;
          this._prev = prev;
          this.phaseTotalMs = this.config.microBreakMs;
          // 从「现在」开始 10 秒：后台被降频时不会一回来就结束。
          this.phaseEndsAt = now + this.config.microBreakMs;
          this.state = State.MICRO_BREAK;
          this._emit('onMicroStart', this.snapshot(now));
          this._emit('onState', prev, State.MICRO_BREAK, this.snapshot(now));
          continue;
        }
        break;
      }

      if (this.state === State.MICRO_BREAK && now >= this.phaseEndsAt) {
        const prev = State.MICRO_BREAK;
        this._prev = prev;
        this.microCount += 1;
        this.state = State.FOCUS;
        // 关键：把相位终点还给主计时，否则下一 tick 会误判整轮结束
        this.phaseEndsAt = this.focusEndsAt;
        this.phaseTotalMs = this.config.focusMs;
        this.focusSegmentStart = now;
        this._emit('onMicroEnd', this.snapshot(now));
        this._emit('onRecallPrompt', this.snapshot(now));
        this.scheduleNextDelay(now);
        this._emit('onState', prev, State.FOCUS, this.snapshot(now));
        continue;
      }

      if (this.state === State.LONG_BREAK && now >= this.phaseEndsAt) {
        const prev = State.LONG_BREAK;
        this._prev = prev;
        this.state = State.IDLE;
        this.phaseEndsAt = 0;
        this.focusEndsAt = 0;
        this.nextDelayAt = 0;
        this.phaseTotalMs = this.config.focusMs;
        this._emit('onLongEnd', this.snapshot(now));
        this._emit('onState', prev, State.IDLE, this.snapshot(now));
        break;
      }
      break;
    }
    const snap = this.snapshot(now);
    this._emit('onTick', snap);
    return snap;
  }

  recordRecall(kind) {
    if (kind === 'flow') this.flowCount += 1;
    else if (kind === 'wander') this.wanderCount += 1;
    this._emit('onRecallRecorded', kind, this.snapshot(Date.now()));
  }

  snapshot(now = Date.now()) {
    const frozen = this.state === State.PAUSED;
    const phaseMs = frozen ? this.frozenPhaseMs : clamp0(this.phaseEndsAt - now);
    const delayMs = frozen
      ? (this.frozenDelayMs >= 0 ? this.frozenDelayMs : -1)
      : (this.nextDelayAt > 0 ? clamp0(this.nextDelayAt - now) : -1);
    let focusMs = this.focusElapsedMs;
    if (this.state === State.FOCUS) focusMs += clamp0(now - this.focusSegmentStart);

    let clockMs = phaseMs;
    if (this.state === State.IDLE) clockMs = this.config.focusMs;
    else if (this.state === State.FOCUS) clockMs = clamp0(this.phaseEndsAt - now);

    return {
      state: this.state,
      resumeState: this.resumeState,
      config: { ...this.config },
      phaseRemainingMs: phaseMs,
      phaseTotalMs: this.phaseTotalMs,
      nextDelayRemainingMs: delayMs,
      clockText: this.state === State.MICRO_BREAK
        ? String(Math.max(0, Math.ceil(phaseMs / 1000))).padStart(2, '0')
        : mmss(clockMs),
      microRemainingMs: this.state === State.MICRO_BREAK ? phaseMs : 0,
      microCount: this.microCount,
      flowCount: this.flowCount,
      wanderCount: this.wanderCount,
      focusElapsedMs: focusMs,
      sessionStartedAt: this.sessionStartedAt,
      lastSkipReason: this.lastSkipReason,
      now,
    };
  }
}
