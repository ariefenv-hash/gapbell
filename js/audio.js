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

/**
 * 三套音色的物理化建模（不是「正弦叠加 + 一个 decay」）：
 *  modes  -> 非谐泛音比 / 相对振幅 / 各自衰减系数（高泛音衰减更快）
 *  beating-> 颂钵两个近频模态产生拍频（真实钵体必然有，不是纯正弦）
 *  chirp  -> 水滴气泡共振**上扬**、木鱼腔体轻微下滑（物理方向，不搞反）
 *  attack -> 钵慢起振、木鱼/水滴瞬时
 */
const TIMBRES = {
  bowl: {
    label: '西藏颂钵', type: 'sine', base: 196, decay: 2.4,
    attack: 0.055, beating: 0.0035, chirp: 0,
    modes: [
      { r: 1, a: 1, d: 1 }, { r: 2.01, a: 0.42, d: 0.72 },
      { r: 2.98, a: 0.24, d: 0.55 }, { r: 4.07, a: 0.13, d: 0.40 },
      { r: 5.43, a: 0.07, d: 0.30 },
    ],
  },
  wood: {
    label: '禅意木鱼', type: 'sine', base: 330, decay: 0.24,
    attack: 0.004, beating: 0, chirp: -0.05,
    modes: [{ r: 1, a: 1, d: 1 }, { r: 1.62, a: 0.30, d: 0.60 }, { r: 2.31, a: 0.12, d: 0.40 }],
    transient: { freq: 900, Q: 2.4, dur: 0.025, peak: 0.16 },
  },
  drop: {
    label: '清晨水滴', type: 'sine', base: 700, decay: 0.30,
    attack: 0.002, beating: 0, chirp: 0.32,
    modes: [{ r: 1, a: 1, d: 1 }, { r: 2.02, a: 0.18, d: 0.5 }],
    transient: { freq: 3200, Q: 1.2, dur: 0.015, peak: 0.055 },
  },
};

/** 循环 crossfade 长度（50ms）：足够长以抹平滤波器/积分器的状态差异。 */
const LOOP_FADE_SECONDS = 0.05;

/**
 * 频谱/听觉校验用：白噪声参考（verify-audio-spectrum.mjs 拿它标定斜率）。
 * 不参与产品通道，仅作数值基准。
 */
export function generateWhiteNoise(sampleRate, seconds = 2) {
  const len = Math.floor(sampleRate * seconds);
  const d = new Float32Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return d;
}

/**
 * 生成一段「首尾真正无缝」的循环噪声，返回 Float32Array。
 *
 * 循环 crossfade：多生成 fade 个样本，把头部 fade 段从「尾部状态的延续」
 * 渐变回原始头部，使 out[0] 是 out[len-1] 的下一帧；滤波器/积分器的状态
 * 差异被混合掉而不是切断。纯函数、不依赖 AudioContext。
 *
 * 三通道按声学仿真建模（不是简单套一层低通）：
 *  - rain  温柔雨声：带限宽带雨幕（双一阶高低通）+ 慢速风调制（0.08Hz）
 *          + 泊松雨滴脉冲（1.2~3.2kHz 阻尼共振，8~25ms 指数包络）。
 *  - pink  深海粉红噪：Paul Kellet 七极点 -3dB/oct 近似（精确系数）
 *          + 极慢水下涌动（0.05Hz）+ 轻微高频衰减。
 *  - brown 温暖棕噪：漏积分器 -6dB/oct + DC 阻断去漂移
 *          + 稀疏壁炉噼啪（短指数衰减爆裂）。
 */
export function generateLoopNoise(kind, sampleRate, seconds = BUFFER_SECONDS) {
  const len = Math.floor(sampleRate * seconds);
  const fade = Math.max(64, Math.floor(sampleRate * LOOP_FADE_SECONDS));
  const n = len + fade;
  const d = new Float32Array(n);
  const clamp = (v) => (v > 1 ? 1 : v < -1 ? -1 : v);

  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0, lp = 0, hp = 0, dc = 0;
  // 雨滴 / 壁炉噼啪的事件状态（跨循环边界由 crossfade 抹平）
  let dropAmp = 0, dropPhase = 0, dropFreq = 1800, dropDecay = 0.99;
  let crackAmp = 0, crackDecay = 0.9;
  const windPhase = Math.random() * Math.PI * 2;

  for (let i = 0; i < n; i++) {
    const white = Math.random() * 2 - 1;
    const t = i / sampleRate;
    let v;
    if (kind === 'rain') {
      // 雨幕：低通 + 去次声隆隆，组合成带限 hiss
      lp = lp * 0.86 + white * 0.14;
      hp = hp * 0.995 + (lp - hp) * 0.02;
      const wind = 0.86 + 0.14 * Math.sin(2 * Math.PI * 0.08 * t + windPhase);
      v = (lp - hp * 0.35) * 2.05 * wind;
      // 泊松雨滴：平均约 22 次/秒，每次是阻尼共振「嗒」而非单样本尖刺
      if (Math.random() < 22 / sampleRate) {
        dropAmp = 0.10 + Math.random() * 0.16;
        dropFreq = 1200 + Math.random() * 2000;
        dropDecay = Math.exp(-1 / (sampleRate * (0.008 + Math.random() * 0.017)));
        dropPhase = 0;
      }
      if (dropAmp > 1e-5) {
        dropPhase += 2 * Math.PI * dropFreq / sampleRate;
        v += dropAmp * Math.sin(dropPhase);
        dropAmp *= dropDecay;
      }
    } else if (kind === 'pink') {
      // Paul Kellet 粉红噪近似，-3dB/oct
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      v = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
      // 深海：极慢涌动 + 轻微高频衰减
      v *= 0.90 + 0.10 * Math.sin(2 * Math.PI * 0.05 * t);
    } else {
      // 棕噪：白噪漏积分，低频壁炉感；DC 阻断防止长时间漂移
      last = (last + 0.02 * white) / 1.02;
      dc = dc * 0.9995 + last * 0.0005;
      v = (last - dc) * 3.4;
      // 稀疏壁炉噼啪：平均约 3 次/秒，短指数爆裂
      if (Math.random() < 3 / sampleRate) {
        crackAmp = 0.06 + Math.random() * 0.10;
        crackDecay = Math.exp(-1 / (sampleRate * 0.006));
      }
      if (crackAmp > 1e-5) {
        v += crackAmp * white;
        crackAmp *= crackDecay;
      }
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

/**
 * 程序化房间脉冲响应（零外部音频文件）：指数衰减噪声 + 少量早期反射。
 * 用于给提示音一点真实空间尾音，而不是干巴巴的正弦叠加。
 */
export function generateReverbIR(sampleRate, seconds = 1.05) {
  const len = Math.floor(sampleRate * seconds);
  const buf = new Float32Array(len * 2);
  for (let ch = 0; ch < 2; ch++) {
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const decay = Math.pow(1 - i / len, 2.6);
      lp = lp * 0.72 + (Math.random() * 2 - 1) * 0.28; // 略去刺耳高频
      let v = lp * decay * 0.42;
      // 早期反射：几个离散回声，不是连续混响
      for (const [ms, g] of [[17, 0.30], [29, 0.22], [43, 0.14]]) {
        const k = Math.floor(sampleRate * ms / 1000);
        if (i === k) v += g * (ch ? -1 : 1);
      }
      buf[ch * len + i] = v;
    }
  }
  return { dataL: buf.subarray(0, len), dataR: buf.subarray(len), length: len };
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
      // 程序化房间脉冲响应：零外部文件，给提示音一点真实空间尾音
      const ir = generateReverbIR(this.ctx.sampleRate);
      const irBuf = this.ctx.createBuffer(2, ir.length, this.ctx.sampleRate);
      irBuf.getChannelData(0).set(ir.dataL);
      irBuf.getChannelData(1).set(ir.dataR);
      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = irBuf;
      this.wet = this.ctx.createGain();
      this.wet.gain.value = 0.16;
      this.cueBus.connect(this.reverb);
      this.reverb.connect(this.wet);
      this.wet.connect(this.master);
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

  /**
   * 单个泛音簇。每个模态有独立衰减包络；钵的模态拆成 ±beating 的近频对产生拍频；
   * chirp 作用于起振后的短窗。返回节点集合供 cleanupCues 统一淡出。
   */
  _voice(freq, { dur, chirp = 0, peak = 0.18, type = 'sine', delay = 0,
                 modes = [{ r: 1, a: 1, d: 1 }], attack = 0.018, beating = 0 } = {}) {
    if (!this.ready) return null;
    const t0 = this.ctx.currentTime + delay;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 1.15 + 0.02);
    env.connect(this.cueBus);

    const oscs = [];
    const chirpEnd = t0 + Math.min(0.10, dur * 0.6);
    for (const m of modes) {
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(Math.max(0.0002, m.a), t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.02, dur * m.d));
      g.connect(env);
      const detunes = beating > 0 ? [1 - beating / 2, 1 + beating / 2] : [1];
      for (const dt of detunes) {
        const osc = this.ctx.createOscillator();
        osc.type = type;
        const f = freq * m.r * dt;
        osc.frequency.setValueAtTime(f, t0);
        if (chirp) osc.frequency.exponentialRampToValueAtTime(Math.max(40, f * (1 + chirp)), chirpEnd);
        osc.connect(g);
        osc.start(t0);
        osc.stop(t0 + dur * 1.15 + 0.05);
        oscs.push({ osc, g });
      }
    }
    const cue = { env, oscs };
    this.activeCues.add(cue);
    oscs[0].osc.onended = () => {
      this.activeCues.delete(cue);
      try { env.disconnect(); } catch (_) { /* 已断开 */ }
      for (const { osc } of oscs) { try { osc.disconnect(); } catch (_) { /* 已断开 */ } }
      // 模态 gain 由 osc 断开后自然可回收
    };
    return cue;
  }

  /** 木鱼/水滴的瞬态噪声层，让音色不纯是正弦。 */
  /** 木鱼腔体 / 水滴飞溅的瞬态噪声层，参数由音色表给出。 */
  _transient({ freq = 1400, Q = 1.1, dur = 0.06, peak = 0.12, delay = 0 } = {}) {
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
    bp.frequency.value = freq;
    bp.Q.value = Q;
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
      type: t.type, modes: t.modes, attack: t.attack, beating: t.beating,
      chirp: t.chirp, dur: t.decay, ...extra,
    };
  }

  _strike(freq, extra = {}) {
    const t = TIMBRES[this.timbre] || TIMBRES.bowl;
    this._voice(freq, this._timbreOpts(extra));
    if (t.transient) this._transient({ ...t.transient, delay: extra.delay || 0 });
  }

  /** 提示闭眼放空：低音、单次敲击、泛音逐层向下衰减（不靠整体音高下滑）。 */
  playBreakStart() {
    const t = TIMBRES[this.timbre] || TIMBRES.bowl;
    const base = this.timbre === 'drop' ? 520 : this.timbre === 'wood' ? 290 : t.base;
    this._strike(base, { peak: 0.22, dur: Math.min(t.decay, 2.6) });
    // 颂钵再补一个低八度弱基音，形成温润下沉的泛音底
    if (this.timbre === 'bowl') this._voice(base * 0.5, this._timbreOpts({ delay: 0.12, peak: 0.08, dur: 1.8 }));
    return true;
  }

  /** 提示睁眼回神：更高、更亮、双音（0.16s 间隔），微上扬。 */
  playBreakEnd() {
    const t = TIMBRES[this.timbre] || TIMBRES.bowl;
    const base = this.timbre === 'wood' ? 430 : this.timbre === 'drop' ? 880 : t.base * 2;
    const dur = this.timbre === 'bowl' ? 1.6 : t.decay;
    this._strike(base, { peak: 0.18, dur });
    this._strike(base * 1.25, { delay: 0.16, peak: 0.16, dur });
    return true;
  }

  /** 整轮结束：舒缓明亮的三和弦钟声，逐个敲出并留出混响尾音。 */
  playSessionComplete() {
    const base = this.timbre === 'wood' ? 261.63 : this.timbre === 'drop' ? 523.25 : 329.63;
    const dur = this.timbre === 'bowl' ? 3.0 : 1.2;
    [1, 1.25, 1.5].forEach((r, i) => {
      this._strike(base * r, { delay: i * 0.18, peak: 0.15, dur: dur - i * 0.15 });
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

