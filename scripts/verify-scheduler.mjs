#!/usr/bin/env node
/** 状态机数值验证：绝对时间戳 / 末尾保护 / 暂停冻结 / 后台对齐。零依赖。 */
import { Scheduler, State, PRESETS, validateConfig, nextDelayMs } from '../js/scheduler.js';

const ok = [], bad = [];
const check = (c, m) => (c ? ok : bad).push(m);
const T0 = 1_700_000_000_000;
const MIN = 60_000;
const events = [];
const h = (n) => (...a) => events.push([n, ...a]);
const hooks = {
  onMicroStart: h('microStart'), onMicroEnd: h('microEnd'),
  onSessionComplete: h('complete'), onSkipLast: h('skip'),
  onRecallPrompt: h('recall'),
};

// 1. 配置校验
check(validateConfig({ minIntervalMs: 59_000, maxIntervalMs: 120_000, focusMs: 30 * MIN, microBreakMs: 10_000, longBreakMs: 5 * MIN }).ok === false, '下限 <60s 被拒');
check(validateConfig({ minIntervalMs: 9 * MIN, maxIntervalMs: 3 * MIN, focusMs: 30 * MIN, microBreakMs: 10_000, longBreakMs: 5 * MIN }).ok === false, 'min>max 被拒');
const cfg = { minIntervalMs: MIN, maxIntervalMs: 2 * MIN, focusMs: 3 * MIN, microBreakMs: 10_000, longBreakMs: 5 * MIN };
check(validateConfig(cfg).ok === true, '合法配置通过');
check(nextDelayMs(cfg, () => 0) === MIN, 'rng=0 → 下限');
check(nextDelayMs(cfg, () => 1) === 2 * MIN, 'rng=1 → 上限');

// 2. 末尾保护全链路（固定 rng=0，delay=60s）
{
  const s = new Scheduler({ ...hooks, onSkipLast: (r) => events.push(['skip', r]) });
  s.setRng(() => 0); // 确定性：delay 恒为 60s
  s.setConfig(cfg, T0);
  s.start(T0);
  check(s.state === State.FOCUS, 'start → FOCUS');
  check(s.phaseEndsAt === T0 + 3 * MIN, '主终点 = 绝对时间戳');
  s.scheduleNextDelay(T0);
  check(s.nextDelayAt === T0 + MIN, '首次调度 = t0+60s');

  s.tick(T0 + MIN);
  check(s.state === State.MICRO_BREAK, '到点进入 10 秒微休息');
  check(s.phaseEndsAt === T0 + MIN + 10_000, '微休息 10s 绝对终点');
  s.tick(T0 + MIN + 10_000);
  check(s.state === State.FOCUS && s.microCount === 1, '微休息结束回专注并计数');
  const d2 = s.nextDelayAt - (T0 + MIN + 10_000);
  check(d2 === MIN, '回神后按 rng 重新调度 60s');
  const t2 = s.nextDelayAt;
  s.tick(t2);
  s.tick(t2 + 10_000);
  check(s.microCount === 2, '第二次微休息');
  check(s.lastSkipReason === 'too-close', '末尾 <=45s 跳过（too-close）');
  check(s.nextDelayAt === 0, '末尾不再调度');

  s.tick(T0 + 3 * MIN);
  check(s.state === State.LONG_BREAK, '主计时结束 → 大休息');
  check(events.filter((e) => e[0] === 'complete').length === 1, '整轮结束只响一次');
  s.tick(T0 + 3 * MIN + 5 * MIN);
  check(s.state === State.IDLE, '大休息结束 → IDLE');
}

// 3. 暂停冻结与无缝续接
{
  const s = new Scheduler(hooks);
  s.setConfig({ ...cfg, focusMs: 50 * MIN, minIntervalMs: 3 * MIN, maxIntervalMs: 5 * MIN }, T0);
  s.start(T0);
  const delay0 = s.nextDelayAt - T0;
  s.tick(T0 + 30_000);
  s.pause(T0 + 30_000);
  check(s.state === State.PAUSED, 'pause → PAUSED');
  check(s.frozenPhaseMs === 50 * MIN - 30_000, '主倒计时冻结');
  check(s.frozenDelayMs === delay0 - 30_000, '下次随机触发剩余毫秒数冻结');
  s.tick(T0 + 600_000);
  check(s.snapshot(T0 + 600_000).phaseRemainingMs === 50 * MIN - 30_000, '暂停期间不推进');
  s.resume(T0 + 600_000);
  check(s.state === State.FOCUS, 'resume 回 FOCUS');
  check(s.phaseEndsAt === T0 + 600_000 + 50 * MIN - 30_000, '主倒计时无缝续接');
  check(s.nextDelayAt === T0 + 600_000 + delay0 - 30_000, '随机触发无缝续接');
}

// 4. 后台降频：一次性对齐，不补放旧响铃
{
  const s = new Scheduler(hooks);
  s.setConfig(cfg, T0);
  s.setRng(() => 0);
  s.start(T0);
  s.tick(T0 + 5 * MIN); // 跳过整个 3 分钟主计时
  check(s.state === State.LONG_BREAK || s.state === State.IDLE, '长时间不 tick 后一次性对齐');
  check(s.microCount === 0, '不补放旧微休息');
}

// 5. 预设取值
check(PRESETS.starter.focusMs === 30 * MIN && PRESETS.starter.longBreakMs === 5 * MIN, '入门预设');
check(PRESETS.classic.minIntervalMs === 3 * MIN && PRESETS.classic.maxIntervalMs === 5 * MIN, '经典心流 3–5min');
check(PRESETS.ultradian.focusMs === 90 * MIN && PRESETS.ultradian.longBreakMs === 20 * MIN, '90/20 预设');

console.log(`\n  状态机 ${ok.length} 项 / 失败 ${bad.length}`);
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); process.exit(1); }
console.log('  ✅ 配置 / 随机 / 末尾保护 / 暂停冻结 / 后台对齐 / 预设 全绿');
