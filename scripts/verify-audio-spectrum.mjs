#!/usr/bin/env node
/**
 * 白噪音「准确性」数值验证：node scripts/verify-audio-spectrum.mjs
 *
 * 用零依赖 radix-2 FFT 做 Welch 周期图，再对倍频程带功率做最小二乘拟合，
 * 得到 dB/oct 斜率，核验三通道的声学模型确实成立（而不是贴了个名字）：
 *   白噪 ~0 dB/oct（基准） / 粉噪 ~-3 / 棕噪 ~-6，
 *   雨声有 1~4kHz 雨滴共振带，棕噪低频占优。
 */
import { generateLoopNoise, generateWhiteNoise } from '../js/audio.js';

const ok = [], bad = [];
const check = (c, m) => (c ? ok : bad).push(m);
const RATE = 48000, SECONDS = 3, N = 4096, HOP = 2048;

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

function psd(d) {
  const acc = new Float64Array(N / 2 + 1);
  let windows = 0;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  let wnorm = 0; for (let i = 0; i < N; i++) wnorm += win[i] * win[i];
  for (let off = 0; off + N <= d.length; off += HOP) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = d[off + i] * win[i];
    fft(re, im);
    for (let k = 0; k <= N / 2; k++) acc[k] += (re[k] * re[k] + im[k] * im[k]) / wnorm;
    windows++;
  }
  for (let k = 0; k < acc.length; k++) acc[k] /= windows;
  return acc;
}

function bandPower(p, lo, hi) {
  let s = 0, n = 0;
  for (let k = Math.max(1, Math.ceil(lo * N / RATE)); k <= Math.min(N / 2, Math.floor(hi * N / RATE)); k++) {
    s += p[k]; n++;
  }
  return n ? s / n : 1e-20;
}

/** 对 8 个倍频程带做 log2(f) ~ 10log10(P) 线性回归，返回 dB/oct。 */
function slope(p) {
  const xs = [], ys = [];
  for (let f = 94; f <= 12000; f *= 2) {
    const P = bandPower(p, f / Math.SQRT2, f * Math.SQRT2);
    xs.push(Math.log2(f)); ys.push(10 * Math.log10(P));
  }
  const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  return num / den;
}

function stats(d) {
  let s2 = 0, peak = 0;
  for (const v of d) { s2 += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
  return { rms: Math.sqrt(s2 / d.length), peak };
}

for (let round = 0; round < 3; round++) {
  const sets = {
    white: generateWhiteNoise(RATE, SECONDS),
    rain: generateLoopNoise('rain', RATE, SECONDS),
    pink: generateLoopNoise('pink', RATE, SECONDS),
    brown: generateLoopNoise('brown', RATE, SECONDS),
  };
  const P = {}, S = {}, st = {};
  for (const k of Object.keys(sets)) { P[k] = psd(sets[k]); S[k] = slope(P[k]); st[k] = stats(sets[k]); }
  const tag = `round${round + 1}`;
  check(Math.abs(S.white) < 1.6, `${tag} 白噪基准 ~0 dB/oct (${S.white.toFixed(2)})`);
  check(S.pink < -1.6 && S.pink > -4.4, `${tag} 粉噪 ~-3 dB/oct (${S.pink.toFixed(2)})`);
  check(S.brown < -4.0 && S.brown > -8.2, `${tag} 棕噪 ~-6 dB/oct (${S.brown.toFixed(2)})`);
  check(S.pink > S.brown + 1.0, `${tag} 粉噪比棕噪更亮 (${S.pink.toFixed(2)} > ${S.brown.toFixed(2)})`);

  // 雨滴共振：1~4kHz 相对棕噪同带明显更强
  const rainHi = 10 * Math.log10(bandPower(P.rain, 1000, 4000));
  const brownHi = 10 * Math.log10(bandPower(P.brown, 1000, 4000));
  check(rainHi - brownHi > 8, `${tag} 雨声 1~4kHz 雨滴共振带 (${(rainHi - brownHi).toFixed(1)} dB)`);
  // 棕噪低频占优
  const brownLo = 10 * Math.log10(bandPower(P.brown, 60, 250));
  check(brownLo - brownHi > 14, `${tag} 棕噪低频壁炉感 (${(brownLo - brownHi).toFixed(1)} dB)`);
  // 电平合理：不削波、也不至于听不见
  for (const k of ['rain', 'pink', 'brown']) {
    check(st[k].peak <= 1.0001, `${tag} ${k} 不削波 (${st[k].peak.toFixed(3)})`);
    check(st[k].rms > 0.008 && st[k].rms < 0.6, `${tag} ${k} 有效电平 (${st[k].rms.toFixed(3)})`);
  }
}

console.log(`\n  频谱准确性 ${ok.length} 项 / 失败 ${bad.length}`);
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); process.exit(1); }
console.log('  ✅ 白/粉/棕斜率 + 雨滴共振带 + 低频壁炉感 + 电平，三轮全绿');
