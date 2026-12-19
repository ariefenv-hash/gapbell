/**
 * GapBell 视觉反馈控制器（基于 GSAP；CDN 不可达时用 Web Animations API 降级）。
 *
 * 专注态：低频缓慢呼吸光环，不分散注意力。
 * 微休息：全屏柔和暗场淡入 + 10 秒缓慢收缩舒展的 SVG 进度光球。
 * 状态切换：丝滑弹性过渡与标题脉动；prefers-reduced-motion 全量收敛。
 *
 * 注意：不使用形状库、不使用多重形变加载器、不铺背景拼贴（实验田禁令）。
 */

const CIRC = 2 * Math.PI * 74; // orb-progress r=74

export class Vfx {
  constructor() {
    this.gsap = window.gsap || null;
    this.reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.el = {
      outer: document.getElementById('halo-outer'),
      mid: document.getElementById('halo-mid'),
      core: document.getElementById('halo-core'),
      readout: document.querySelector('.readout'),
      stateLabel: document.getElementById('state-label'),
      clock: document.getElementById('clock'),
      veil: document.getElementById('micro-veil'),
      orb: document.querySelector('.micro-orb'),
      orbProgress: document.getElementById('orb-progress'),
      orbFill: document.querySelector('.orb-fill'),
      microCount: document.getElementById('micro-count'),
      microHint: document.querySelector('.micro-hint'),
    };
    this.breatheAnims = [];
    this.progressAnim = null;
    this.veilAnim = null;
    this.orbAnim = null;
    this.el.orbProgress.style.strokeDasharray = String(CIRC);
    this.el.orbProgress.style.strokeDashoffset = String(CIRC);
  }

  _anims(target, keyframes, options) {
    if (this.reduced) return null;
    const items = Array.isArray(target) ? target : [target];
    return items.filter(Boolean).map((el) => el.animate(keyframes, options));
  }

  stopBreathing() {
    if (this.gsap) {
      if (this.breatheTween) this.breatheTween.kill();
      this.breatheTween = null;
      this.gsap.set([this.el.outer, this.el.mid, this.el.core], { clearProps: 'transform,opacity' });
    }
    for (const a of this.breatheAnims) { try { a.cancel(); } catch (_) { /* 已取消 */ } }
    this.breatheAnims = [];
  }

  startBreathing() {
    this.stopBreathing();
    if (this.reduced) return;
    const layers = [this.el.outer, this.el.mid, this.el.core];
    if (this.gsap) {
      this.breatheTween = this.gsap.to(layers, {
        scale: 1.055,
        opacity: 0.86,
        duration: 4.4,
        ease: 'sine.inOut',
        yoyo: true,
        repeat: -1,
        stagger: 0.35,
      });
      return;
    }
    // WAAPI 降级：同样的低频起伏，不依赖外链
    layers.forEach((el, i) => {
      const a = this._anims(el, [
        { transform: 'scale(1)', opacity: '1' },
        { transform: 'scale(1.055)', opacity: '0.86' },
      ], { duration: 4400, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out', delay: i * 350 });
      if (a) this.breatheAnims.push(a[0]);
    });
  }

  /** 状态切换：弹性过渡 + 标题脉动，绝不叠加逐帧形变。 */
  transitionState(state) {
    const { readout, stateLabel, clock } = this.el;
    if (this.reduced) return;
    if (this.gsap) {
      this.gsap.fromTo(readout, { scale: 0.975, opacity: 0.72 }, {
        scale: 1, opacity: 1, duration: 0.62, ease: 'back.out(1.5)', overwrite: true,
      });
      this.gsap.fromTo(stateLabel, { y: 5, opacity: 0.35 }, {
        y: 0, opacity: 1, duration: 0.55, ease: 'elastic.out(1, 0.6)', overwrite: true,
      });
      this.gsap.fromTo(clock, { scale: 0.985 }, {
        scale: 1, duration: 0.7, ease: 'back.out(1.8)', overwrite: true,
      });
    } else {
      this._anims(readout, [
        { transform: 'scale(0.975)', opacity: '0.72' },
        { transform: 'scale(1)', opacity: '1' },
      ], { duration: 620, easing: 'cubic-bezier(.22,1.35,.36,1)' });
      this._anims(stateLabel, [
        { transform: 'translateY(5px)', opacity: '0.35' },
        { transform: 'translateY(0)', opacity: '1' },
      ], { duration: 550, easing: 'ease-out' });
    }
    if (state === 'FOCUS') this.startBreathing();
    else this.stopBreathing();
  }

  /** 微休息：暗场淡入 + 光球缓慢收缩舒展 + 10 秒进度环。 */
  showMicroBreak(seconds, onProgress) {
    const { veil, orb, orbProgress, orbFill, microCount } = this.el;
    veil.hidden = false;
    veil.setAttribute('aria-hidden', 'false');
    document.body.classList.add('is-micro');
    const t = document.getElementById('toast');
    if (t) t.classList.remove('is-on');
    orbProgress.style.strokeDashoffset = String(CIRC);
    microCount.textContent = String(Math.ceil(seconds));

    if (this.reduced) {
      veil.style.opacity = '1';
    } else if (this.gsap) {
      this.gsap.killTweensOf([veil, orb, orbFill, orbProgress]);
      this.gsap.to(veil, { opacity: 1, duration: 0.62, ease: 'power2.out' });
      this.gsap.fromTo(orb, { scale: 0.88, opacity: 0 }, {
        scale: 1, opacity: 1, duration: 0.85, ease: 'back.out(1.4)',
      });
      this.gsap.to(orbFill, {
        scale: 0.82, transformOrigin: '50% 50%', duration: seconds / 2,
        yoyo: true, repeat: 1, ease: 'sine.inOut',
      });
      this.gsap.to(orbProgress, {
        strokeDashoffset: 0, duration: seconds, ease: 'none',
        onUpdate: () => {
          if (typeof onProgress === 'function') {
            const v = parseFloat(this.gsap.getProperty(orbProgress, 'strokeDashoffset')) || 0;
            onProgress(1 - v / CIRC);
          }
        },
      });
      return;
    } else {
      veil.style.opacity = '1';
    }

    // WAAPI / reduced-motion 的进度与计数由主循环每 200ms 驱动
    this._fallbackProgress = { start: performance.now(), seconds, onProgress };
  }

  /** 每 tick 更新：微休息剩余秒数、降级进度环。 */
  updateMicro(remainingMs, totalMs) {
    const s = Math.max(0, Math.ceil(remainingMs / 1000));
    this.el.microCount.textContent = String(s);
    if (this._fallbackProgress) {
      const p = Math.min(1, Math.max(0, 1 - remainingMs / (totalMs || 1)));
      this.el.orbProgress.style.strokeDashoffset = String(CIRC * (1 - p));
      if (typeof this._fallbackProgress.onProgress === 'function') this._fallbackProgress.onProgress(p);
    }
  }

  hideMicroBreak() {
    const { veil, orb, orbFill, orbProgress } = this.el;
    this._fallbackProgress = null;
    document.body.classList.remove('is-micro');
    veil.setAttribute('aria-hidden', 'true');
    if (this.gsap) {
      this.gsap.killTweensOf([veil, orb, orbFill, orbProgress]);
      this.gsap.to(veil, {
        opacity: 0, duration: this.reduced ? 0.01 : 0.52, ease: 'power2.in',
        onComplete: () => { veil.hidden = true; veil.style.opacity = ''; },
      });
    } else {
      veil.style.opacity = '0';
      veil.hidden = true;
    }
  }

  openModal(modal) {
    modal.hidden = false;
    const card = modal.querySelector('.modal-card');
    if (this.reduced) { modal.style.opacity = '1'; return; }
    if (this.gsap) {
      this.gsap.to(modal, { opacity: 1, duration: 0.26, ease: 'power2.out' });
      this.gsap.fromTo(card, { y: 26, opacity: 0, scale: 0.97 }, {
        y: 0, opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(1.35)',
      });
    } else {
      modal.style.opacity = '1';
      this._anims(card, [
        { transform: 'translateY(26px) scale(.97)', opacity: '0' },
        { transform: 'translateY(0) scale(1)', opacity: '1' },
      ], { duration: 420, easing: 'cubic-bezier(.22,1.35,.36,1)' });
    }
  }

  closeModal(modal) {
    const done = () => { modal.hidden = true; modal.style.opacity = ''; };
    if (this.reduced) { done(); return; }
    if (this.gsap) {
      this.gsap.to(modal, { opacity: 0, duration: 0.22, ease: 'power2.in', onComplete: done });
    } else { done(); }
  }

  toast(el, text) {
    if (document.body.classList.contains('is-micro')) return;
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('is-on'), 2200);
  }
}

export const ORB_CIRCUMFERENCE = CIRC;
