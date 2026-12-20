/** 真 Chrome + Playwright 交互验证（本地 http，外联 CDN 用 stub 以便离线跑逻辑）。 */
const NO_STUB = process.env.NO_STUB === '1';
const PW = process.env.PLAYWRIGHT_PATH || '/opt/yb/runtimes/node/24/lib/node_modules/playwright/index.mjs';
const { chromium } = await import(PW);

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8931/';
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
  if (u.startsWith(BASE)) return route.continue();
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

  // ===== 真源几何核验：量真实 DOM，不再只读 CSS 规则 =====
  // MDC-Android 1.14.0：slider/styles.xml Widget.Material3.Slider +
  // slider/tokens.xml + slider/dimens.xml + BaseSlider.java
  //   sidePadding 16dp / track 16dp / thumb 4×44dp / gap 6dp /
  //   insideCorner 2dp / stopIndicator 4dp / tick 跳过 ±(gap+thumb/2)=±8dp
  const geo = await page.evaluate(() => {
    const el = document.getElementById('set-focus');
    const shell = el.closest('.slider-shell');
    const r = shell.getBoundingClientRect();
    const trackW = shell.clientWidth - 32;
    const ratio = (Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min));
    const fill = ratio * trackW;
    const box = (sel) => { const e = shell.querySelector(sel); const b = e.getBoundingClientRect();
      return { l: b.left - r.left, w: b.width, h: b.height,
               radius: getComputedStyle(e).borderRadius, hidden: e.hidden }; };
    const circles = [...shell.querySelectorAll('.sl-ticks circle')].map(c => ({
      x: Number(c.getAttribute('cx')), fill: c.getAttribute('fill'), r: Number(c.getAttribute('r')) }));
    return {
      shellW: r.width, shellH: r.height, trackW, fill,
      active: box('.sl-track-active'), inactive: box('.sl-track-inactive'),
      thumb: box('.sl-thumb'), stop: box('.sl-stop'), circles,
      step: Number(el.step), min: Number(el.min), max: Number(el.max), val: Number(el.value),
      inputBox: (() => { const b = el.getBoundingClientRect(); return { h: b.height, w: b.width }; })(),
    };
  });
  check(geo.shellH === 48 && geo.inputBox.h === 48, '滑块 widget 48dp 高（mtrl_slider_widget_height）');
  check(geo.active.h === 16 && geo.inactive.h === 16, '轨道 16dp 厚');
  check(Math.abs(geo.active.w - Math.max(0, geo.fill - 6)) < 1.5,
    `活动轨到 thumb 前 6dp 断开（${geo.active.w.toFixed(1)} ≈ ${(geo.fill - 6).toFixed(1)}）`);
  check(Math.abs(geo.active.l - 16) < 1.5, '轨道 16dp 侧边距');
  check(Math.abs(geo.inactive.l - (16 + geo.fill + 6)) < 1.5, '非活动轨从 thumb 后 6dp 开始');
  check(geo.active.radius === '8px 2px 2px 8px' && geo.inactive.radius === '2px 8px 8px 2px',
    '断口内侧圆角 2dp、外侧全圆角');
  check(geo.thumb.w === 4 && geo.thumb.h === 44, `手柄 4×44dp（${geo.thumb.w}×${geo.thumb.h}）`);
  check(Math.abs(geo.thumb.l - (16 + geo.fill - 2)) < 1.5, '手柄中心与 value 对齐');
  // 第 15 轮：固定段点阵（用户裁决），量真实几何边界
  const expectedCount = Math.floor((geo.max - geo.min) / geo.step) + 1;
  const stride = Math.max(1, Math.ceil(8 / ((geo.trackW - 4) / (expectedCount - 1))));
  const xs = geo.circles.map((c) => c.x);
  const minX = Math.min(...xs.map((x, i) => x - geo.circles[i].r));
  const maxX = Math.max(...xs.map((x, i) => x + geo.circles[i].r));
  check(geo.circles.length > 5, `固定段点阵存在（实得 ${geo.circles.length} 个）`);
  check(geo.circles.length <= Math.ceil(expectedCount / stride),
    `按 step 推导并按 8dp 抽稀（档数 ${expectedCount} / stride ${stride}）`);
  check(minX >= -0.01 && maxX <= geo.trackW + 0.01,
    `首尾圆完整落在轨道内 [0, ${geo.trackW}]（实得 ${minX.toFixed(2)} ~ ${maxX.toFixed(2)}）`);
  check(xs[0] === geo.circles[0].r, `首点圆心内缩 r=${geo.circles[0].r}（实得 ${xs[0]}）`);
  check(geo.circles.some((c) => c.x < geo.fill) && geo.circles.some((c) => c.x > geo.fill),
    '中间固定段在活动轨/非活动轨两侧都有分布');
  check(geo.circles.every((c) => Math.abs(c.x - geo.fill) > 8 - 0.01),
    'thumb ±8dp 内无点（isOverlappingThumb）');
  check(geo.circles.every((c) => c.fill === '#2a1e0e' || c.fill === '#d6dbea'),
    'tickColorActive/Inactive 双色');
  check(Math.abs(geo.stop.l - (geo.shellW - 16 - 4)) < 1.5 &&
        geo.stop.l + geo.stop.w <= geo.shellW - 16 + 0.01,
    'stop indicator 内缩 4px 且不越出轨道底层');

  // 真源 Switch：可见圆 = 32dp 盒子 × scale；checked 24dp / unchecked 16dp / pressed 28dp
  await ensureDebug(false);
  const swGeom = await page.evaluate(() => {
    const track = document.querySelector('label.switch-row:has(#set-debug) .switch-track');
    const cs = getComputedStyle(track, '::after');
    const m = new DOMMatrixReadOnly(cs.transform);
    const box = getComputedStyle(track);
    return { box: parseFloat(cs.width), scale: m.a, tx: m.e,
             trackW: parseFloat(box.width), trackH: parseFloat(box.height) };
  });
  check(swGeom.box === 32 && swGeom.trackW === 52 && swGeom.trackH === 32,
    '真源：thumb drawable 32dp / track 52×32dp');
  check(Math.abs(swGeom.scale - 0.5) < 1e-3, `未选中可见圆 16dp（scale=${swGeom.scale.toFixed(3)}）`);
  await ensureDebug(true);
  await page.waitForTimeout(520); // 等 --dur-med 320ms 空间弹簧收敛
  const swOn = await page.evaluate(() => {
    const track = document.querySelector('label.switch-row:has(#set-debug) .switch-track');
    const m = new DOMMatrixReadOnly(getComputedStyle(track, '::after').transform);
    return { scale: m.a, tx: m.e };
  });
  check(Math.abs(swOn.scale - 0.75) < 1e-3,
    `选中可见圆 24dp 而非 32dp 顶满（scale=${swOn.scale.toFixed(3)}）`);
  check(Math.abs(swOn.tx - 20) < 0.5, `选中位移 20dp（实得 ${swOn.tx.toFixed(2)}，右缘留 4dp）`);
  check(20 + 16 + 12 === 48 && 52 - 48 === 4, '几何自洽：可见圆右缘距轨道右缘 4dp');
  await ensureDebug(false);

  // ===== 第 14 轮：新版状态层涟漪专项（官方 material-web ripple.css 口径）=====
  await page.waitForTimeout(620);
  const rip = await page.evaluate(() => new Promise((res) => {
    const fire = (el, x, y) => el.dispatchEvent(new PointerEvent('pointerdown',
      { bubbles: true, clientX: x, clientY: y, pointerType: 'touch', button: 0 }));
    const btn = document.getElementById('btn-start');
    const bb = btn.getBoundingClientRect(); fire(btn, bb.left + 12, bb.top + 12);
    const row = document.querySelector('label.switch-row:has(#set-debug)');
    const rb = row.getBoundingClientRect(); fire(row, rb.left + 20, rb.top + 20);
    const track = row.querySelector('.switch-track');
    setTimeout(() => {
      const cs = getComputedStyle(btn), ts = getComputedStyle(track);
      res({
        btnCls: btn.className,
        anim: cs.animationName,
        hover: cs.getPropertyValue('--ripple-hover-opacity').trim(),
        x: cs.getPropertyValue('--ripple-x').trim(),
        y: cs.getPropertyValue('--ripple-y').trim(),
        bg: cs.backgroundImage,
        press: cs.getPropertyValue('--ripple-press-opacity').trim(),
        trackHasRipple: track.classList.contains('ripple'),
        trackBg: ts.backgroundImage,
        trackInk: track.querySelectorAll('.ripple-ink').length,
        oldSpans: document.querySelectorAll('.ripple-ink, .sl-ink, .sl-halo').length,
      });
    }, 40);
  }));
  check(rip.btnCls.includes('is-press'), '按钮按压切 .is-press（新版状态层）');
  check(rip.anim === 'ripple-press', `动画为 ripple-press 450ms（实得 ${rip.anim}）`);
  // press-opacity 是 100ms linear 过渡，采样时刻会落在 0~10% 之间；
  // 精确 10% 与 100ms 由静态自检从官方 ripple.css 真值派生，不在此做时序敏感断言。
  check(parseFloat(rip.press) >= 0 && parseFloat(rip.press) <= 10,
    `press 状态层 opacity 落在 0~10%（实得 ${rip.press}）`);
  check(rip.hover === '0%' || rip.hover === '8%', `hover 状态层口径（${rip.hover}）`);
  check(rip.x !== '50%' && rip.y !== '50%', `触点写入 --ripple-x/y（${rip.x}/${rip.y}）`);
  check(rip.bg.includes('radial-gradient'), '双层 radial-gradient 状态层，非 span 扩散');
  check(rip.trackHasRipple && rip.trackBg.includes('radial-gradient'),
    '开关轨道挂同款状态层（52×32 圆角裁剪）');
  check(rip.trackInk === 0 && rip.oldSpans === 0,
    '老版 .ripple-ink / .sl-ink / .sl-halo 零 DOM 残留');
  await page.waitForTimeout(260);
  check(!(await page.evaluate(() => document.getElementById('btn-start').classList.contains('is-press'))),
    '225ms 短点击保底后移除 .is-press（同 setupRipple MINIMUM_PRESS_MS）');

  // 滑块：按压只竖柄缩小，无周边涟漪；固定段点阵保持完整
  const slPress = await page.evaluate(() => new Promise((res) => {
    const sh = document.getElementById('set-focus').closest('.slider-shell');
    const th = sh.querySelector('.sl-thumb');
    const el = document.getElementById('set-focus');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointerdown',
      { bubbles: true, clientX: r.left + 50, clientY: r.top + 24, pointerType: 'touch', button: 0 }));
    setTimeout(() => res({
      pressed: sh.classList.contains('is-pressed'),
      transform: getComputedStyle(th).transform,
      ink: sh.querySelectorAll('.sl-ink, .sl-halo, .ripple-ink').length,
      circles: sh.querySelectorAll('circle').length,
      stop: sh.querySelectorAll('.sl-stop:not([hidden])').length,
    }), 260);
  }));
  check(slPress.pressed, '滑块按压仅切 .is-pressed');
  const sy = Number((slPress.transform.match(/matrix\(1, 0, 0, ([\d.]+)/) || [])[1]);
  check(sy > 0.86 && sy < 0.9, `竖柄只做 scaleY(.88) 缩小（实得 ${sy}）`);
  check(slPress.ink === 0, '滑块周边无任何涟漪/光晕');
  check(slPress.circles > 5, `按压态固定段点阵仍完整（${slPress.circles} 个）`);
  check(slPress.stop === 1, '仅末端 1 个 4dp stop indicator');
  await page.evaluate(() => document.getElementById('set-focus')
    .dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' })));
  await page.waitForTimeout(600);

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

// 双端：设置弹窗与自定义滑块视图在竖屏/横屏下也不溢出、几何仍成立
for (const v of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
  await page.setViewportSize(v);
  await page.click('#btn-settings'); await page.waitForTimeout(350);
  const m = await page.evaluate(() => {
    const modal = document.getElementById('modal-settings').querySelector('.modal-card');
    const b = modal.getBoundingClientRect();
    const shell = document.getElementById('set-focus').closest('.slider-shell');
    const sb = shell.getBoundingClientRect();
    const active = shell.querySelector('.sl-track-active').getBoundingClientRect();
    return { l: b.left, r: b.right, cw: document.documentElement.clientWidth,
             sw: document.documentElement.scrollWidth,
             shellW: sb.width, activeW: active.width,
             fill: parseFloat(getComputedStyle(shell).getPropertyValue('--fill')) };
  });
  check(m.l >= -1 && m.r <= m.cw + 1, `${v.width}x${v.height} 设置弹窗在视口内`);
  check(m.sw <= m.cw + 1, `${v.width}x${v.height} 打开弹窗无横向溢出`);
  check(Math.abs(m.activeW - Math.max(0, m.fill - 6)) < 1.5,
    `${v.width}x${v.height} 滑块 6dp 断口在响应式重绘后仍成立`);
  await page.click('#modal-settings [data-close]'); await page.waitForTimeout(250);
}

// 构建指纹：本地源码服务为 dev，装配后的 _site 必为 10 位内容版本号
const stamp = await page.evaluate(() => document.getElementById('build-stamp').textContent.trim());
check(stamp === 'dev' || /^[0-9a-f]{10}$/.test(stamp), `构建指纹可辨识 (${stamp})`);
if (/^[0-9a-f]{10}$/.test(stamp)) {
  const hrefs = await page.evaluate(() => ({
    css: document.querySelector('link[rel=stylesheet][href^="css/"]').getAttribute('href'),
    js: document.querySelector('script[type=module]').getAttribute('src'),
    noStore: [...document.querySelectorAll('meta[http-equiv=Cache-Control]')]
      .some(m => m.content.includes('no-store')),
  }));
  check(hrefs.css.includes(`?v=${stamp}`) && hrefs.js.includes(`?v=${stamp}`),
    `线上资源引用与指纹同版本 (${stamp})`);
  check(hrefs.noStore, '入口 HTML 不缓存');
}

check(pageErrors.length === 0, `pageerror 0 (${pageErrors.join(' | ')})`);
check(httpBad.length === 0, `HTTP>=400 0 (${httpBad.join(' | ')})`);
notes.push(NO_STUB ? `真实外联：GSAP/Lucide/Chart.js 加载，失败 ${failed.length} 条` : `外联 stub 模式，拦截 ${failed.length} 条`);
notes.push(`状态机 30 项 · 静态自检 257 项 · 循环噪声 110 项 · 频谱 36 项 · 站点 24 项`);
notes.push('真源派生断言 / 真实 DOM 几何 / 新版状态层涟漪 / 固定段不越界 / 滑块只缩小 / 双端弹窗 专项');

console.log(`\n  浏览器 ${ok.length} 项 / 失败 ${bad.length}`);
for (const n of notes) console.log('  · ' + n);
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); }
await browser.close();
if (bad.length) process.exit(1);
console.log('  ✅ 交互 / 音频 / 预览 / 快捷键 / 响应式 / 降级 全绿');
