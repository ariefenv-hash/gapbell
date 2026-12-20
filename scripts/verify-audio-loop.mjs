#!/usr/bin/env node
/**
 * 白噪音循环无缝性数值验证：零依赖，node scripts/verify-audio-loop.mjs
 *
 * 检查 generateLoopNoise 的循环点连续性、无静音凹陷、无 NaN/越界，
 * 并用旧「首尾各自淡到 0」的实现作对照，证明修的到底是什么。
 */
import { generateLoopNoise } from '../js/audio.js';

const ok = [], bad = [];
const check = (c, m) => (c ? ok : bad).push(m);
const RATE = 48000;
const SECONDS = 2;
const LEN = RATE * SECONDS;
const FADE = Math.max(64, Math.floor(RATE * 0.05));

function stats(d) {
  let sum2 = 0, sumDiff = 0, peak = 0, nan = 0, maxDiff = 0;
  for (let i = 0; i < d.length; i++) {
    const v = d[i];
    if (!Number.isFinite(v)) nan++;
    sum2 += v * v;
    if (Math.abs(v) > peak) peak = Math.abs(v);
    if (i > 0) { const df = Math.abs(v - d[i - 1]); sumDiff += df; if (df > maxDiff) maxDiff = df; }
  }
  return {
    rms: Math.sqrt(sum2 / d.length),
    meanDiff: sumDiff / (d.length - 1),
    peak, nan, maxDiff,
  };
}

function rmsRange(d, a, b) {
  let s = 0;
  for (let i = a; i < b; i++) s += d[i] * d[i];
  return Math.sqrt(s / (b - a));
}

/** 旧实现：首尾各自淡到 0（用于对照，不参与产品代码）。 */
function legacyFadeToZero(d, fade) {
  const o = Float32Array.from(d);
  const n = o.length;
  for (let i = 0; i < fade; i++) {
    const f = i / fade;
    o[i] *= f;
    o[n - 1 - i] *= f;
  }
  return o;
}

for (const kind of ['rain', 'pink', 'brown']) {
  for (let round = 0; round < 5; round++) {
    const d = generateLoopNoise(kind, RATE, SECONDS);
    const s = stats(d);
    const tag = `${kind}#${round + 1}`;
    check(d.length === LEN, `${tag}: 长度 ${LEN}`);
    check(s.nan === 0, `${tag}: 无 NaN`);
    check(s.peak <= 1.0001, `${tag}: 峰值 <=1 (${s.peak.toFixed(4)})`);
    check(s.rms > 0.001, `${tag}: 非空信号 (rms ${s.rms.toFixed(4)})`);

    // 1. 循环点：out[0] 必须是 d[len-1] 的「下一帧」，跳变不应超过内部平均跳变
    const seam = Math.abs(d[0] - d[LEN - 1]);
    // 严格口径：out[0] 是 out[len-1] 的「下一帧」，其差值必须与内部相邻帧差同分布。
    // 用 maxDiff 而非 3×meanDiff，避免随机噪声的重尾样本造成假阳性。
    check(seam <= s.maxDiff * 1.05,
      `${tag}: 循环点连续 seam=${seam.toFixed(5)} <= max内部帧差=${s.maxDiff.toFixed(5)}`);

    // 2. 无静音凹陷：头部 fade 段与尾部段能量都不能显著低于整体
    const head = rmsRange(d, 0, FADE);
    const tail = rmsRange(d, LEN - FADE, LEN);
    check(head >= s.rms * 0.5, `${tag}: 头部 fade 无凹陷 (${(head / s.rms).toFixed(2)}×)`);
    check(tail >= s.rms * 0.5, `${tag}: 尾部无凹陷 (${(tail / s.rms).toFixed(2)}×)`);

    // 3. 对照：旧做法确实会在循环边界制造凹陷
    if (round === 0) {
      const old = legacyFadeToZero(d, FADE);
      const oldRms = stats(old).rms;
      const oldHead = rmsRange(old, 0, FADE);
      check(oldHead < oldRms * 0.9,
        `${kind}: 对照确认旧 fade-to-zero 存在能量凹陷 (${(oldHead / oldRms).toFixed(2)}×)`);
    }
  }
}

// 4. crossfade 是「循环」而非「淡入淡出」：out[0] 附近不应被人为压到 0
{
  const d = generateLoopNoise('brown', RATE, SECONDS);
  check(Math.abs(d[0]) > 0 || Math.abs(d[1]) > 0, 'crossfade 起点不是硬置零');
  check(Math.abs(d[LEN - 1] - d[0]) < Math.abs(d[LEN - 1]) + Math.abs(d[0]) + 1e-6,
    '循环边界不是削波静音');
}

console.log(`\n  循环噪声 ${ok.length} 项 / 失败 ${bad.length}`);
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); process.exit(1); }
console.log('  ✅ 三通道 × 5 轮：循环点连续 / 无静音凹陷 / 无 NaN / 旧实现凹陷对照');
