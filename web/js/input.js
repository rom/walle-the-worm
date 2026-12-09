// Input: keyboard (remappable), gamepads and touch (swipes and an optional
// on-screen pad). Everything is turned into actions: up, down, left,
// right, pause, confirm, back, mute, restart.
import { actionForCode } from './settings.js';

export class Input {
  constructor(handler) {
    this.handler = handler; // (action, info) => void
    this.capture = null; // key binder: next key goes here
    this.pads = {};
    this.enabled = true;
    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('blur', () => { this.pads = {}; });
    requestAnimationFrame(() => this.poll());
  }

  key(e) {
    if (this.capture) {
      e.preventDefault();
      e.stopPropagation();
      const cb = this.capture;
      this.capture = null;
      cb(e.code);
      return;
    }
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' && !['range', 'checkbox', 'color', 'radio', 'button'].includes(t.type) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (typing) {
      if (e.code === 'Escape') this.handler('back', { source: 'key' });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let action = actionForCode(e.code);
    if (!action && e.code === 'Escape') action = 'back';
    if (!action && e.code === 'Backspace') action = 'back';
    if (!action) return;
    // Enter/Space on a focused button: let the browser click it.
    if (action === 'confirm' && t && t.tagName === 'BUTTON') return;
    if (['up', 'down', 'left', 'right', 'confirm', 'pause'].includes(action) || action === 'back') e.preventDefault();
    this.handler(action, { source: 'key', repeat: e.repeat, code: e.code });
  }

  // captureNext hands the next key press to cb (settings key binder).
  captureNext(cb) { this.capture = cb; }

  poll() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const now = performance.now();
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const st = this.pads[gp.index] || (this.pads[gp.index] = { held: {}, rep: {} });
      const b = (i) => !!(gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5));
      const ax = gp.axes || [];
      const state = {
        up: b(12) || ax[1] < -0.55, down: b(13) || ax[1] > 0.55, left: b(14) || ax[0] < -0.55, right: b(15) || ax[0] > 0.55,
        confirm: b(0), back: b(1), pause: b(9), mute: b(8) && !b(9), restart: false,
      };
      for (const [a, on] of Object.entries(state)) {
        if (on && !st.held[a]) { st.held[a] = true; st.rep[a] = now + 380; this.handler(a, { source: 'pad' }); }
        else if (on && ['up', 'down', 'left', 'right'].includes(a) && now > st.rep[a]) { st.rep[a] = now + 110; this.handler(a, { source: 'pad', repeat: true }); }
        else if (!on) st.held[a] = false;
      }
    }
    requestAnimationFrame(() => this.poll());
  }

  // attachSwipe turns swipes on el into directions.
  attachSwipe(el) {
    let sx = 0, sy = 0, active = false, moved = false;
    el.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      sx = t.clientX; sy = t.clientY; active = true; moved = false;
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (!active) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx, dy = t.clientY - sy;
      const th = Math.max(18, Math.min(window.innerWidth, window.innerHeight) * 0.035);
      if (Math.abs(dx) < th && Math.abs(dy) < th) return;
      this.handler(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'), { source: 'touch' });
      sx = t.clientX; sy = t.clientY; moved = true;
      e.preventDefault();
    }, { passive: false });
    el.addEventListener('touchend', () => {
      if (active && !moved) this.handler('tap', { source: 'touch' });
      active = false;
    });
  }

  // attachPad wires the on-screen direction buttons.
  attachPad(root) {
    root.querySelectorAll('[data-dir]').forEach((b) => {
      const fire = (e) => { e.preventDefault(); this.handler(b.dataset.dir, { source: 'touch' }); b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 120); };
      b.addEventListener('touchstart', fire, { passive: false });
      b.addEventListener('mousedown', fire);
    });
  }
}
