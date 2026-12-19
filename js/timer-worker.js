/**
 * 独立 Web Worker 定时心跳：每 200ms 向主线程发一次 { type:'tick', now }。
 *
 * 说明（不吹）：浏览器仍可能对后台 Worker 降频，所以调度器一律用
 * Date.now() 绝对时间戳差值算剩余时间；Worker 只是「有机会就算一次」，
 * 即便被降频到 1 分钟一次，恢复时也会一次性对齐，绝不会丢进度或补放旧响铃。
 */
const TICK_MS = 200;
let timer = null;

function start() {
  if (timer !== null) return;
  timer = setInterval(() => {
    self.postMessage({ type: 'tick', now: Date.now(), uptime: performance.now() });
  }, TICK_MS);
  self.postMessage({ type: 'ready', now: Date.now() });
}

function stop() {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

self.onmessage = (e) => {
  const t = e && e.data && e.data.type;
  if (t === 'stop') stop();
  else if (t === 'start' || t === 'ping') start();
};

// 加载即启动：主线程无需显式发 start 也能收到心跳。
start();
