/**
 * GapBell 音频引擎 —— 纯原生 Web Audio API，零外部音频文件。
 *
 * 双提示音盲辨：playBreakStart（温润低沉、向下泛音衰减）/
 * playBreakEnd（清脆轻快、微上扬双音）/ playSessionComplete（明亮三和弦钟声）。
 * 三套合成音色：西藏颂钵 / 禅意木鱼 / 清晨水滴。
 * 三通道程序化白噪音 + 主静音 + Audio Ducking（0.8s 淡出至 35%，1.2s 回升）。
 * 所有渐变一律 linearRampToValueAtTime / exponentialRampToValueAtTime，防咔哒声。
 */

const CH_GAIN = { rain: 0.55, pink: 0.42, brown: 0.85 };
const DUCK_SCALE = 0.35;
const DUCK_OUT_S = 0.8;
const DUCK_IN_S = 1.2;
const BUFFER_SECONDS = 4;

const TIMBRES = {
  bowl: { label: '西藏颂钵', partials: [1, 2.01, 2.98, 4.07, 5.43], amps: [1, 0.42, 0.24, 0.13, 0.07], base: 196, decay: 2.4, type: 'sine' },
  wood: { label: '禅意木鱼', partials: [1, 2.4, 3.9], amps: [1, 0.3, 0.12], base: 172, decay: 0.42, type: 'triangle' },
  drop: { label: '清晨水滴', partials: [1, 2.02], amps: [1, 0.18], base: 520, decay: 0.85, type: 'sine' },
};

/** 循环 crossfade 长度（50ms）：足够长以抹平滤波器/积分器的状态差异。 */
const LOOP_FADE_SECONDS = 0.05;

/**
 * 生成一段「首尾真正无缝」的循环噪声，返回 Float32Array。
 *
 * 旧做法把首尾各自淡到 0：循环点虽然不爆音，却每 4 秒出现一次可听的
 * 音量凹陷；对粉噪/棕噪还叠加了滤波器状态、积分器 last 的瞬间跳变。
 *
 * 正确做法是 **循环 crossfade**：多生成 fade 个样本，把头部 fade 段
 * 从「尾部状态的延续」渐变回原始头部。于是 out[0] === 原始 d[len]
 * （即 d[len-1] 的下一帧），与循环边界 out[len-1] === d[len-1] 严格连续；
 * 头部 fade 段则把这个尾部状态平滑带回原来的波形，状态差异被混合掉而不是切断。
 *
 * 纯函数、不依赖 AudioContext，便于 scripts/verify-audio-loop.mjs 做数值验证。
 */
export function generateLoopNoise(kind, sampleRate, seconds = BUFFER_SECONDS) {
  const len = Math.floor(sampleRate * seconds);
  const fade = Math.max(64, Math.floor(sampleRate * LOOP_FADE_SECONDS));
  const n = len + fade;
  const d = new Float32Array(n);
  const clamp = (v) => (v > 1 ? 1 : v < -1 ? -1 : v);

  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < n; i++) {
    const white = Math.random() * 2 - 1;
    let v;
    if (kind === 'rain') {
      // 一阶低通白噪 + 稀疏雨滴脉冲
      b0 = b0 * 0.86 + white * 0.14;
      v = b0 * 1.9;
      if (Math.random() < 0.00035) v += (Math.random() * 2 - 1) * 0.5;
    } else if (kind === 'pink') {
      // Paul Kellet 粉红噪近似
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      v = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    } else {
      // 棕噪：白噪积分，低频壁炉感
      last = (last + 0.02 * white) / 1.02;
      v = last * 3.4;
    }
    d[i] = clamp(v);
  }

  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    if (i < fade) {
      const w = i / fade;
      out[i] = d[len + i] * (1 - w) + d[i] * w;
    } else {
      out[i] = d[i];
    }
  }
  return out;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.cueBus = null;
    this.channels = {};
    this.volumes = { rain: 0.20, pink: 0, brown: 0 };
    this.muted = false;
    this.duckEnabled = true;
    this.ducked = false;
    this.timbre = 'bowl';
    this.activeCues = new Set();
    this.ready = false;
  }

  /** 首次用户交互时解锁 AudioContext；重复调用安全。 */
  unlock() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return Promise.resolve(false);
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
      this.cueBus = this.ctx.createGain();
      this.cueBus.gain.value = 0.9;
      this.cueBus.connect(this.master);
      this._buildChannels();
      this.ready = true;
    }
    if (this.ctx.state === 'suspended') return this.ctx.resume().then(() => true).catch(() => false);
    return Promise.resolve(true);
  }

  _noiseBuffer(kind) {
    const rate = this.ctx.sampleRate;
    const data = generateLoopNoise(kind, rate, BUFFER_SECONDS);
    const buf = this.ctx.createBuffer(1, data.length, rate);
    buf.getChannelData(0).set(data);
    return buf;
  }

  _buildChannels() {
    for (const ch of Object.keys(CH_GAIN)) {
      const src = this.ctx.createBufferSource();
      src.buffer = this._noiseBuffer(ch);
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = this._target(ch);
      src.connect(gain);
      gain.connect(this.master);
      src.start(0);
      this.channels[ch] = { src, gain };
    }
  }

  _target(ch) {
    return this.volumes[ch] * CH_GAIN[ch] * (this.ducked ? DUCK_SCALE : 1);
  }

  _ramp(ch, seconds) {
    if (!this.ready) return;
    const { gain } = this.channels[ch];
    const now = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(this._target(ch), now + seconds);
  }

  setChannelVolume(ch, v) {
    const value = Math.max(0, Math.min(1, Number(v) || 0));
    this.volumes[ch] = value;
    this._ramp(ch, 0.06);
    return value;
  }

  setMuted(on) {
    this.muted = !!on;
    if (!this.ready) return this.muted;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.linearRampToValueAtTime(this.muted ? 0 : 1, now + 0.12);
    return this.muted;
  }

  setDuckEnabled(on) {
    this.duckEnabled = !!on;
    if (!this.duckEnabled && this.ducked) this.duck(false);
    return this.duckEnabled;
  }

  /** 白噪音自动闪避：0.8s 降到当前音量 35%，1.2s 平滑回升。 */
  duck(on) {
    const want = !!on && this.duckEnabled;
    if (want === this.ducked) return;
    this.ducked = want;
    const seconds = want ? DUCK_OUT_S : DUCK_IN_S;
    for (const ch of Object.keys(this.channels)) this._ramp(ch, seconds);
  }

  setTimbre(id) {
    if (TIMBRES[id]) this.timbre = id;
    return this.timbre;
  }

  /** 单个泛音簇；返回振荡器节点便于统一清理。 */
  _voice(freq, { dur, glide = 0, peak = 0.18, type = 'sine', delay = 0, partials = [1], amps = [1] }) {
    if (!this.ready) return null;
    const t0 = this.ctx.currentTime + delay;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    env.connect(this.cueBus);

    const oscs = [];
    partials.forEach((ratio, i) => {
      const osc = this.ctx.createOscillator();
      osc.type = type;
      const f = freq * ratio;
      osc.frequency.setValueAtTime(f, t0);
      if (glide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, f * (1 + glide)), t0 + dur * 0.85);
      const g = this.ctx.createGain();
      g.gain.value = amps[i] || 0.1;
      osc.connect(g);
      g.connect(env);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
      oscs.push({ osc, g });
    });
    const cue = { env, oscs, stop: null };
    this.activeCues.add(cue);
    oscs[0].osc.onended = () => {
      this.activeCues.delete(cue);
      try { env.disconnect(); } catch (_) { /* 已断开 */ }
      for (const { osc, g } of oscs) {
        try { osc.disconnect(); g.disconnect(); } catch (_) { /* 已断开 */ }
      }
    };
    return cue;
  }

  /** 木鱼/水滴的瞬态噪声层，让音色不纯是正弦。 */
  _transient(delay = 0, peak = 0.12, dur = 0.06) {
    if (!this.ready) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400;
    bp.Q.value = 1.1;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bp); bp.connect(g); g.connect(this.cueBus);
    src.start(t0); src.stop(t0 + dur + 0.01);
    src.onended = () => {
      try { src.disconnect(); bp.disconnect(); g.disconnect(); } catch (_) { /* 已断开 */ }
    };
  }

  _timbreOpts(extra = {}) {
    const t = TIMBRES[this.timbre] || TIMBRES.bowl;
    return {
      type: t.type,
      partials: t.partials,
      amps: t.amps,
      dur: t.decay,
      ...extra,
    };
  }

  /** 提示闭眼放空：温润低沉、略带向下泛音衰减。 */
  playBreakStart() {
    const t = TIMBRES[this.timbre] || TIMBRES.bowl;
    const base = this.timbre === 'drop' ? 420 : this.timbre === 'wood' ? 155 : 180;
    this._voice(base, this._timbreOpts({ glide: -0.16, peak: 0.22, dur: Math.min(t.decay, 2.6) }));
    if (this.timbre === 'wood') this._transient(0, 0.16, 0.08);
    if (this.timbre === 'drop') this._voice(base * 0.5, this._timbreOpts({ delay: 0.13, peak: 0.09, glide: -0.1, dur: 0.6 }));
    return true;
  }

  /** 提示睁眼回神：清脆轻快、略带微上扬的双音。 */
  playBreakEnd() {
    const t = TIMBRES[this.timbre] || TIMBRES.bowl;
    const base = this.timbre === 'wood' ? 260 : this.timbre === 'drop' ? 760 : 392;
    const dur = this.timbre === 'bowl' ? 1.5 : 0.55;
    this._voice(base, this._timbreOpts({ glide: 0.06, peak: 0.18, dur }));
    this._voice(base * 1.25, this._timbreOpts({ delay: 0.16, glide: 0.09, peak: 0.16, dur }));
    if (this.timbre === 'wood' || this.timbre === 'drop') {
      this._transient(0, 0.1, 0.05);
      this._transient(0.16, 0.08, 0.05);
    }
    return true;
  }

  /** 整轮结束：舒缓明亮的三和弦钟声。 */
  playSessionComplete() {
    const base = this.timbre === 'wood' ? 261.63 : this.timbre === 'drop' ? 523.25 : 329.63;
    const dur = this.timbre === 'bowl' ? 3.0 : 1.2;
    [1, 1.25, 1.5].forEach((r, i) => {
      this._voice(base * r, this._timbreOpts({ delay: i * 0.18, peak: 0.15, dur: dur - i * 0.15, glide: 0.01 }));
    });
    return true;
  }

  /** 进入 FOCUS / 重置时：把仍在响的提示音淡出，不硬切、不泄漏节点。 */
  cleanupCues() {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    for (const cue of this.activeCues) {
      try {
        cue.env.gain.cancelScheduledValues(now);
        cue.env.gain.setValueAtTime(cue.env.gain.value, now);
        cue.env.gain.linearRampToValueAtTime(0.0001, now + 0.12);
      } catch (_) { /* 节点自然结束 */ }
    }
  }

  getState() {
    return {
      ready: this.ready,
      ctxState: this.ctx ? this.ctx.state : 'uninitialized',
      timbre: this.timbre,
      muted: this.muted,
      ducked: this.ducked,
      duckEnabled: this.duckEnabled,
      volumes: { ...this.volumes },
      activeCues: this.activeCues.size,
    };
  }
}

export const TIMBRE_LIST = Object.entries(TIMBRES).map(([id, t]) => ({ id, label: t.label }));
