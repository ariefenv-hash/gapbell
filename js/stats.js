/**
 * GapBell 轻量持久化与统计（localStorage + Chart.js）。
 *
 * 保存历史完成会话、总专注分钟数、累计微休息次数、自定义偏好参数。
 * 「回神盲打」：微休息结束后 6 秒淡出小条，或随时按 1 / 2 记录。
 * 统计面板：最近会话心流/走神分布 + 每日累计专注时长柱状图。
 */

const KEY = 'gapbell.v1';
const PROMPT_MS = 6000;

const EMPTY = () => ({
  history: [],
  totalFocusMinutes: 0,
  totalMicroBreaks: 0,
  flowTotal: 0,
  wanderTotal: 0,
  prefs: {},
});

export class Stats {
  constructor() {
    this.data = this._load();
    this.charts = {};
    this.promptTimer = null;
    this.pendingSession = null;
  }

  _load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return EMPTY();
      const d = JSON.parse(raw);
      const e = EMPTY();
      return {
        history: Array.isArray(d.history) ? d.history : e.history,
        totalFocusMinutes: Number(d.totalFocusMinutes) || 0,
        totalMicroBreaks: Number(d.totalMicroBreaks) || 0,
        flowTotal: Number(d.flowTotal) || 0,
        wanderTotal: Number(d.wanderTotal) || 0,
        prefs: d.prefs && typeof d.prefs === 'object' ? d.prefs : {},
      };
    } catch (_) {
      return EMPTY();
    }
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); return true; }
    catch (_) { return false; }
  }

  getPrefs() { return { ...this.data.prefs }; }
  setPrefs(p) { this.data.prefs = { ...this.data.prefs, ...p }; this.save(); }

  /** 一轮结束（进入大休息）时记一笔会话。 */
  recordSession(snap) {
    const minutes = Math.round((snap.focusElapsedMs / 60000) * 10) / 10;
    const entry = {
      at: Date.now(),
      date: new Date().toISOString().slice(0, 10),
      presetId: snap.config.presetId,
      label: snap.config.label,
      focusMinutes: minutes,
      microBreaks: snap.microCount,
      flow: snap.flowCount,
      wander: snap.wanderCount,
    };
    this.data.history.push(entry);
    if (this.data.history.length > 200) this.data.history.shift();
    this.data.totalFocusMinutes = Math.round((this.data.totalFocusMinutes + minutes) * 10) / 10;
    this.data.totalMicroBreaks += snap.microCount;
    this.data.flowTotal += snap.flowCount;
    this.data.wanderTotal += snap.wanderCount;
    this.pendingSession = entry;
    this.save();
    return entry;
  }

  /** 盲打记录：归到最近一次会话，同时进全局计数；不抢焦点。 */
  recordRecall(kind) {
    if (kind !== 'flow' && kind !== 'wander') return false;
    if (kind === 'flow') this.data.flowTotal += 1;
    else this.data.wanderTotal += 1;
    const last = this.data.history[this.data.history.length - 1];
    if (last) {
      if (kind === 'flow') last.flow = (last.flow || 0) + 1;
      else last.wander = (last.wander || 0) + 1;
    }
    this.save();
    return true;
  }

  /** 绑定盲打小条 DOM，返回 { prompt, record, cancel }。 */
  bindRecallPrompt(snackEl, onDone) {
    const record = (kind) => {
      this.recordRecall(kind);
      this.cancelPrompt();
      if (typeof onDone === 'function') onDone(kind);
    };
    snackEl.querySelectorAll('[data-recall]').forEach((b) => {
      b.addEventListener('click', () => record(b.dataset.recall));
    });
    return {
      prompt: () => {
        snackEl.hidden = false;
        requestAnimationFrame(() => snackEl.classList.add('is-on'));
        clearTimeout(this.promptTimer);
        this.promptTimer = setTimeout(() => this.cancelPrompt(), PROMPT_MS);
      },
      record,
      cancelPrompt: () => this.cancelPrompt(),
    };
  }

  cancelPrompt() {
    clearTimeout(this.promptTimer);
    const el = document.getElementById('snack');
    if (el) {
      el.classList.remove('is-on');
      setTimeout(() => { if (!el.classList.contains('is-on')) el.hidden = true; }, 340);
    }
  }

  renderCards(container) {
    const d = this.data;
    const items = [
      ['累计专注', `${d.totalFocusMinutes.toFixed(1)} min`],
      ['完成会话', `${d.history.length} 轮`],
      ['微休息', `${d.totalMicroBreaks} 次`],
      ['心流 / 走神', `${d.flowTotal} / ${d.wanderTotal}`],
    ];
    container.innerHTML = items.map(([k, v]) =>
      `<div class="stat-card"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
  }

  _fallback(id, lines) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    el.textContent = lines.join('\n');
  }

  /** Chart.js 两图；CDN 不可达时降级为纯文本，不抛错、不空白。 */
  renderCharts() {
    const Chart = window.Chart;
    const cFlow = document.getElementById('chart-flow');
    const cDaily = document.getElementById('chart-daily');
    if (document.getElementById('chart-flow-fallback')) document.getElementById('chart-flow-fallback').hidden = true;
    if (document.getElementById('chart-daily-fallback')) document.getElementById('chart-daily-fallback').hidden = true;

    const recent = this.data.history.slice(-8);
    const dailyMap = {};
    for (const h of this.data.history) dailyMap[h.date] = (dailyMap[h.date] || 0) + (h.focusMinutes || 0);
    const days = Object.keys(dailyMap).sort().slice(-14);

    if (!Chart) {
      this._fallback('chart-flow-fallback', recent.length
        ? recent.map((h, i) => `#${i + 1} ${h.date} 心流 ${h.flow || 0} / 走神 ${h.wander || 0}`)
        : ['尚无会话记录']);
      this._fallback('chart-daily-fallback', days.length
        ? days.map((d) => `${d}  ${dailyMap[d].toFixed(1)} min`)
        : ['尚无会话记录']);
      if (cFlow) cFlow.hidden = true;
      if (cDaily) cDaily.hidden = true;
      return;
    }

    if (cFlow) cFlow.hidden = false;
    if (cDaily) cDaily.hidden = false;
    const common = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#a9afbd', boxWidth: 12, font: { size: 11 } } } },
      scales: {
        x: { ticks: { color: '#a9afbd', font: { size: 10 } }, grid: { color: 'rgba(169,175,189,.10)' } },
        y: { ticks: { color: '#a9afbd', font: { size: 10 } }, grid: { color: 'rgba(169,175,189,.10)' }, beginAtZero: true },
      },
    };

    if (this.charts.flow) this.charts.flow.destroy();
    this.charts.flow = new Chart(cFlow, {
      type: 'bar',
      data: {
        labels: recent.length ? recent.map((_, i) => `#${i + 1}`) : ['—'],
        datasets: [
          { label: '刚才在心流', data: recent.length ? recent.map((h) => h.flow || 0) : [0], backgroundColor: '#e8b877', borderRadius: 6 },
          { label: '刚才走神了', data: recent.length ? recent.map((h) => h.wander || 0) : [0], backgroundColor: '#5b6780', borderRadius: 6 },
        ],
      },
      options: { ...common, scales: { ...common.scales, x: { ...common.scales.x, stacked: true }, y: { ...common.scales.y, stacked: true, ticks: { ...common.scales.y.ticks, precision: 0 } } } },
    });

    if (this.charts.daily) this.charts.daily.destroy();
    this.charts.daily = new Chart(cDaily, {
      type: 'bar',
      data: {
        labels: days.length ? days : ['—'],
        datasets: [{
          label: '专注分钟',
          data: days.length ? days.map((d) => Math.round(dailyMap[d] * 10) / 10) : [0],
          backgroundColor: 'rgba(232,184,119,.72)',
          borderRadius: 6,
        }],
      },
      options: { ...common, plugins: { legend: { display: false } } },
    });
  }

  destroyCharts() {
    for (const k of Object.keys(this.charts)) {
      if (this.charts[k]) this.charts[k].destroy();
    }
    this.charts = {};
  }
}
