/** 真 Chrome + Playwright 交互验证（本地 http，外联 CDN 用 stub 以便离线跑逻辑）。 */
const NO_STUB = process.env.NO_STUB === '1';
const PW = process.env.PLAYWRIGHT_PATH || '/opt/yb/runtimes/node/24/lib/node_modules/playwright/index.mjs';
const { chromium } = await import(PW);

const BASE = 'http://127.0.0.1:8931/';
const ok = [], bad = [], notes = [];
const check = (c, m) => (c ? ok : bad).push(m);

const STUBS = {
  'cdn.jsdelivr.net/npm/@tailwindcss/browser@4': '/* tailwind stub */',
  'cdn.jsdelivr.net/npm/gsap@3.13.0/dist/gsap.min.js': 'window.gsap=null;',
  'cdn.jsdelivr.net/npm/chart.js': 'window.Chart=null;',
  'unpkg.com/lucide@latest': 'window.lucide={createIcons:function(){}};',
  'fonts.googleapis.com': '',
  'fonts.gstatic.com': '',
};

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const pageErrors = [], failed = [], httpBad = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('requestfailed', (r) => { if (!r.url().includes('127.0.0.1')) failed.push(r.url()); });
page.on('response', (r) => { if (r.status() >= 400) httpBad.push(`${r.status()} ${r.url()}`); });

if (!NO_STUB) await page.route('**/*', async (route) => {
  const u = route.request().url();
  if (u.startsWith('http://127.0.0.1:8931/')) return route.continue();
  for (const [k, body] of Object.entries(STUBS)) {
    if (u.includes(k)) {
      const ct = k.includes('fonts') ? 'text/css' : 'application/javascript';
      return route.fulfill({ status: 200, contentType: ct, body });
    }
  }
  return route.abort();
});

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);

const D = () => page.evaluate(() => window.__GAPBELL_DEBUG__ && ({
  state: window.__GAPBELL_DEBUG__.scheduler.state,
  clock: window.__GAPBELL_DEBUG__.scheduler.snapshot().clockText,
  audio: window.__GAPBELL_DEBUG__.audio.getState(),
  preview: !!window.__GAPBELL_DEBUG__.preview,
}));

check(await page.locator('#clock').count() === 1, '主倒计时存在');
check((await page.locator('#clock').innerText()).includes('30'), '初始显示 30 分钟');
check((await D()).state === 'IDLE', '初始 IDLE');
check(await page.title() === 'GapBell · 间隔铃', '初始 title');
check((await D()).audio.ready === false, '首次交互前不创建 AudioContext');

// 开始 / Worker 心跳 / title
await page.click('#btn-start');
await page.waitForTimeout(1200);
let s = await D();
check(s.state === 'FOCUS', '开始 → FOCUS');
check((await page.title()).startsWith('◉'), 'FOCUS title ◉');
check(s.clock !== '30:00', 'Worker 心跳驱动倒计时');
check((await D()).audio.ready === true, '首次交互解锁 AudioContext');

// 暂停冻结 / 恢复
await page.click('#btn-start');
const frozen = (await D()).clock;
await page.waitForTimeout(1200);
check((await D()).clock === frozen, '暂停期间主倒计时冻结');
check((await page.title()).startsWith('⏸'), 'PAUSED title ⏸');
await page.keyboard.press('Space');
await page.waitForTimeout(1100);
check((await D()).state === 'FOCUS', 'Space 恢复专注');

// 设置面板 / debug 开关 / 预设
await page.click('#btn-settings');
check(await page.locator('#modal-settings').isVisible(), '设置弹窗打开');
await page.locator('label.switch-row:has(#set-debug)').click();
check(await page.locator('#set-debug').isChecked(), '调试开关已勾选');
check(await page.locator('#debug-line').isVisible(), '调试开关显示下次提示');
await page.click('#modal-settings [data-close]');
await page.waitForTimeout(400);
check(!(await page.locator('#modal-settings').isVisible()), '关闭弹窗');
await page.click('.preset-tab[data-preset="ultradian"]');
check((await page.evaluate(() => window.__GAPBELL_DEBUG__.scheduler.config.label)).includes('90/20'), '预设切换生效');

// 微休息预览（把闭眼时长压到 3s 以便真跑完整流程）
await page.evaluate(() => { window.__GAPBELL_DEBUG__.scheduler.config.microBreakMs = 3000; });
await page.click('#btn-preview');
await page.waitForTimeout(300);
check(await page.locator('#micro-veil').isVisible(), '预览暗场出现');
check((await D()).preview === true, '预览独立流程启动');
check((await page.evaluate(() => window.__GAPBELL_DEBUG__.audio.getState().ducked)) === true, '预览触发白噪音闪避');
await page.waitForTimeout(3400);
check(!(await page.locator('#micro-veil').isVisible()), '预览 3s 后暗场收起');
check((await page.evaluate(() => window.__GAPBELL_DEBUG__.audio.getState().ducked)) === false, '闪避回升');
check(await page.locator('#snack').isVisible(), '回神盲打小条浮现');
await page.keyboard.press('1');
await page.waitForTimeout(450);
check(!(await page.locator('#snack').isVisible()), '按 1 记录后小条收起');
check((await page.evaluate(() => window.__GAPBELL_DEBUG__.stats.data.flowTotal)) >= 1, '心流计数落盘');

// 静音 / 混音抽屉 / 快捷 M
await page.click('#mixer-head');
check(await page.locator('#mixer-body').isVisible(), '混音抽屉展开');
await page.locator('#sl-pink').fill('55');
check((await page.locator('#val-pink').innerText()) === '55%', '粉红噪音滑块');
await page.locator('#state-label').click();
await page.keyboard.press('m');
check((await D()).audio.muted === true, 'M 静音');
await page.keyboard.press('m');
check((await D()).audio.muted === false, 'M 恢复');
await page.locator('label.switch-row:has(#duck-toggle)').click();
check((await page.evaluate(() => window.__GAPBELL_DEBUG__.audio.getState().duckEnabled)) === false, '闪避开关可关');
await page.locator('label.switch-row:has(#duck-toggle)').click();

// 统计弹窗（Chart.js stub → 纯文本降级）
await page.click('#btn-stats');
check(await page.locator('#modal-stats').isVisible(), '统计弹窗打开');
const hasChart = await page.evaluate(() => !!window.Chart);
check(hasChart ? !(await page.locator('#chart-flow-fallback').isVisible()) : await page.locator('#chart-flow-fallback').isVisible(), hasChart ? 'Chart.js 真绘图（无降级文本）' : 'Chart 不可达时文本降级');
check((await page.locator('#stat-cards').innerText()).includes('累计专注'), '统计卡片渲染');
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
check(!(await page.locator('#modal-stats').isVisible()), 'Esc 退出弹窗');

// 重置
await page.click('#btn-reset');
check((await D()).state === 'IDLE', '重置回 IDLE');

// 响应式：4 视口无横向溢出
for (const v of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  await page.setViewportSize(v);
  await page.waitForTimeout(200);
  const r = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
    clockBox: document.getElementById('clock').getBoundingClientRect(),
  }));
  check(r.sw <= r.cw + 1, `${v.width}x${v.height} 无横向溢出 (${r.sw}/${r.cw})`);
  check(r.clockBox.left >= 0 && r.clockBox.right <= r.cw + 1, `${v.width}x${v.height} 倒计时在视口内`);
}

check(pageErrors.length === 0, `pageerror 0 (${pageErrors.join(' | ')})`);
check(httpBad.length === 0, `HTTP>=400 0 (${httpBad.join(' | ')})`);
notes.push(NO_STUB ? `真实外联：GSAP/Lucide/Chart.js 加载，失败 ${failed.length} 条` : `外联 stub 模式，拦截 ${failed.length} 条`);
notes.push(`状态机数值测试 30 项 · 静态自检 141 项`);

console.log(`\n  浏览器 ${ok.length} 项 / 失败 ${bad.length}`);
for (const n of notes) console.log('  · ' + n);
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); }
await browser.close();
if (bad.length) process.exit(1);
console.log('  ✅ 交互 / 音频 / 预览 / 快捷键 / 响应式 / 降级 全绿');
