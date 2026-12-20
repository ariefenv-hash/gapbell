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

// ===== 纪律专项：正圆手柄 / 勾叉 / M3E 滑块 / 扁平无高光 =====
await page.click('#btn-settings');
await page.waitForTimeout(400);
// 显式控制开关态：前面的用例会留下 checked 状态，后续断言不能依赖隐式状态
const ensureDebug = async (want) => {
  const cur = await page.locator('#set-debug').evaluate(el => el.checked);
  if (cur !== want) {
    await page.locator('label.switch-row:has(#set-debug)').click();
    await page.waitForTimeout(380);
  }
};
{
  await ensureDebug(false);
  const sw = await page.evaluate(() => {
    const track = document.querySelector('label.switch-row:has(#set-debug) .switch-track');
    const cs = getComputedStyle(track, '::after');
    return {
      thumbW: cs.width, thumbH: cs.height, radius: cs.borderRadius,
      trackW: getComputedStyle(track).width, trackH: getComputedStyle(track).height,
      icon: !!track.querySelector('.switch-icon'),
      transform: cs.transform,
    };
  });
  check(sw.thumbW === sw.thumbH, `Switch 手柄正圆 ${sw.thumbW}/${sw.thumbH}`);
  check(sw.thumbW === '32px', 'Switch 手柄 32px 基准（scale 等比，不拉伸）');
  check(sw.trackW === '52px' && sw.trackH === '32px', 'Switch 轨道 52×32');
  check(sw.icon === true, 'Switch 带勾叉图标容器');

  // checked 态：手柄仍正圆、图标位移与手柄同步
  await ensureDebug(true);
  const on = await page.evaluate(() => {
    const track = document.querySelector('label.switch-row:has(#set-debug) .switch-track');
    const cs = getComputedStyle(track, '::after');
    return { w: cs.width, h: cs.height, t: cs.transform,
             iconT: getComputedStyle(track.querySelector('.switch-icon')).transform };
  });
  check(on.w === on.h && on.w === '32px', 'checked 手柄仍为正圆（无拉伸）');
  check(on.iconT !== 'none', 'checked 勾图标随手柄位移');

  // Chrome 不暴露 ::-webkit-slider-* 伪元素的 computed style，按同源 CSS 规则核验
  const sl = await page.evaluate(() => {
    let track = null, thumb = null;
    for (const ss of document.styleSheets) {
      let rules; try { rules = ss.cssRules; } catch (_) { continue; }
      for (const r of rules) {
        if (r.selectorText === '.slider::-webkit-slider-runnable-track') track = r.style;
        if (r.selectorText === '.slider::-webkit-slider-thumb') thumb = r.style;
      }
    }
    return { trackH: track && track.height, thumbW: thumb && thumb.width,
             thumbH: thumb && thumb.height, thumbRadius: thumb && thumb.borderRadius };
  });
  check(sl.trackH === '16px', `M3E 滑块轨道 16px (${sl.trackH})`);
  check(sl.thumbW === '4px' && sl.thumbH === '44px', `M3E 细竖条手柄 4×44 (${sl.thumbW}×${sl.thumbH})`);
  check(sl.thumbRadius === '2px', '手柄非原生圆点');

  // ===== 勾图标断笔专项：几何 + 真渲染像素连通性 =====
  await ensureDebug(true);
  const tick = await page.evaluate(() => {
    const svg = document.querySelector('label.switch-row:has(#set-debug) .switch-icon svg');
    const d = svg.querySelector('.ico-check').getAttribute('d');
    const pts = [...d.matchAll(/([ML])\s*([\d.]+)\s+([\d.]+)/g)]
      .map(m => ({ cmd: m[1], x: +m[2], y: +m[3] }));

    // 用 canvas 的 Path2D 真实描边这条 path，再对墨迹做 4-连通 flood fill
    const countBlobs = (pathData) => {
      const N = 160, S = N / 16;
      const cv = document.createElement('canvas');
      cv.width = cv.height = N;
      const cx = cv.getContext('2d');
      cx.scale(S, S);
      cx.lineWidth = 1.8; cx.lineCap = 'round'; cx.lineJoin = 'round';
      cx.strokeStyle = '#fff';
      cx.stroke(new Path2D(pathData));
      const a = cx.getImageData(0, 0, N, N).data;
      const ink = new Uint8Array(N * N);
      for (let i = 0; i < N * N; i++) ink[i] = a[i * 4 + 3] > 100 ? 1 : 0;
      const seen = new Uint8Array(N * N);
      let blobs = 0, total = 0;
      for (let i = 0; i < N * N; i++) {
        if (!ink[i] || seen[i]) continue;
        blobs++;
        const q = [i]; seen[i] = 1;
        while (q.length) {
          const k = q.pop(); total++;
          const x = k % N, y = (k / N) | 0;
          const nb = [x > 0 ? k - 1 : -1, x < N - 1 ? k + 1 : -1,
                      y > 0 ? k - N : -1, y < N - 1 ? k + N : -1];
          for (const j of nb) if (j >= 0 && ink[j] && !seen[j]) { seen[j] = 1; q.push(j); }
        }
      }
      return { blobs, total };
    };
    return {
      d, pts,
      mCount: (d.match(/M/g) || []).length,
      lCount: (d.match(/L/g) || []).length,
      single: countBlobs(d),
      // 对照：把第二笔起点从拐点移开 3.2px，模拟旧实现「两笔没接上」
      broken: countBlobs('M3 8.4 L6.4 11.8 M9.6 10.6 L13 4.6'),
      checkOpacity: getComputedStyle(svg.querySelector('.ico-check')).opacity,
    };
  });
  check(tick.mCount === 1 && tick.lCount === 2, `勾是单条连续折线（M=${tick.mCount} L=${tick.lCount}）`);
  check(tick.pts.length === 3, '勾由 3 个点组成，拐点被两段共享');
  check(tick.pts[0].cmd === 'M' && tick.pts[1].cmd === 'L' && tick.pts[2].cmd === 'L',
    '勾为 M→L→L 连续路径，无第二笔');
  check(tick.single.blobs === 1,
    `勾描边像素为单一连通块（blobs=${tick.single.blobs}, ink=${tick.single.total}）`);
  check(tick.broken.blobs >= 2,
    `对照确认断笔会被抓到（错开拐点 → blobs=${tick.broken.blobs}）`);
  check(tick.checkOpacity === '1', '选中态勾图标可见');
  await ensureDebug(false);

  const flat = await page.evaluate(() => ({
    orbGrad: !!document.getElementById('orbGrad'),
    radial: document.querySelectorAll('radialGradient').length,
    fill: document.querySelector('.orb-fill').getAttribute('fill'),
    scrim: getComputedStyle(document.documentElement).getPropertyValue('--scrim').trim(),
    coreShadow: getComputedStyle(document.querySelector('.halo-core')).boxShadow,
  }));
  check(flat.orbGrad === false && flat.radial === 0, '暗场无球面径向渐变高光');
  check(flat.fill.startsWith('rgba(') && !flat.fill.includes('url('), '光球为扁平纯色');
  check(flat.scrim === '#080a0f', '暗场完全不透明，主界面不透出');
  check(flat.coreShadow === 'none', 'halo-core 无发光高光');
}
await page.click('#modal-settings [data-close]');
await page.waitForTimeout(400);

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
notes.push(`状态机 30 项 · 静态自检 177 项 · 循环噪声 110 项`);

console.log(`\n  浏览器 ${ok.length} 项 / 失败 ${bad.length}`);
for (const n of notes) console.log('  · ' + n);
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); }
await browser.close();
if (bad.length) process.exit(1);
console.log('  ✅ 交互 / 音频 / 预览 / 快捷键 / 响应式 / 降级 全绿');
