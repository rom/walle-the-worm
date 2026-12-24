// Canvas renderer. The static part of a level (board, walls) is drawn once
// into an off-screen canvas; every frame then draws portals, fruit,
// beetles, the worm (smoothly interpolated between game steps), particles
// and ambient weather on top.
import { t } from './i18n.js';
import { COLS, ROWS, DIRS } from './levels.js';
import { PHASE } from './game.js';
import { sprite } from './sprites.js';
import { Effects, easeOutElastic, easeOutBack } from './effects.js';
import { hexToRgb, mix, shade, rgba } from './themes.js';
import { rng } from './rng.js';

const TAU = Math.PI * 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.fx = new Effects();
    this.cell = 20;
    this.dpr = 1;
    this.theme = null;
    this.level = null;
    this.bg = document.createElement('canvas');
    this.glow = document.createElement('canvas');
    this.hasGlow = false;
    this.ambient = [];
    this.opts = { grid: false, reducedMotion: false, eyes: true };
    this.blinkT = 2;
    this.blink = 0;
    this.time = 0;
  }

  setOptions(o) { Object.assign(this.opts, o); this.fx.level = o.particles ?? this.fx.level; this.fx.shakeOn = o.shake ?? this.fx.shakeOn; this.bgDirty = true; }

  setTheme(theme, skin) {
    this.theme = theme;
    this.skin = theme.forceSkin ? { ...theme.forceSkin } : skin;
    this.bgDirty = true;
    this.makeAmbient();
  }

  setLevel(level) { this.level = level; this.bgDirty = true; }

  // fit sizes the canvas to the largest whole cell size that fits w x h.
  fit(w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const cell = Math.max(6, Math.floor(Math.min(w / COLS, h / ROWS)));
    if (cell === this.cssCell && dpr === this.dpr) return;
    this.cssCell = cell;
    this.dpr = dpr;
    this.cell = cell * dpr;
    this.canvas.style.width = cell * COLS + 'px';
    this.canvas.style.height = cell * ROWS + 'px';
    this.canvas.width = Math.round(cell * COLS * dpr);
    this.canvas.height = Math.round(cell * ROWS * dpr);
    this.bgDirty = true;
  }

  get W() { return this.canvas.width; }
  get H() { return this.canvas.height; }

  // --- static background ----------------------------------------------------------

  drawBackground() {
    const { theme: t, level: l, cell: c } = this;
    if (!t || !l) return;
    this.bg.width = this.glow.width = this.W;
    this.bg.height = this.glow.height = this.H;
    const g = this.bg.getContext('2d');
    const gl = this.glow.getContext('2d');
    gl.clearRect(0, 0, this.W, this.H);
    this.hasGlow = false;
    // checkerboard
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      g.fillStyle = (x + y) % 2 ? t.board[1] : t.board[0];
      g.fillRect(x * c, y * c, c, c);
    }
    // soft light from the top-left, vignette at the edges
    const lg = g.createRadialGradient(this.W * 0.3, this.H * 0.2, 0, this.W * 0.5, this.H * 0.5, this.W * 0.75);
    lg.addColorStop(0, 'rgba(255,255,255,0.10)');
    lg.addColorStop(0.6, 'rgba(255,255,255,0)');
    lg.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = lg;
    g.fillRect(0, 0, this.W, this.H);
    if (t.pixel) { // LCD dot matrix
      g.fillStyle = 'rgba(15,56,15,0.08)';
      for (let x = 0; x <= COLS; x++) g.fillRect(x * c - 0.5, 0, 1, this.H);
      for (let y = 0; y <= ROWS; y++) g.fillRect(0, y * c - 0.5, this.W, 1);
    } else if (this.opts.grid) {
      g.strokeStyle = t.grid.replace(/[\d.]+\)$/, '0.22)');
      g.lineWidth = Math.max(1, this.dpr * 0.75);
      g.beginPath();
      for (let x = 1; x < COLS; x++) { g.moveTo(x * c, 0); g.lineTo(x * c, this.H); }
      for (let y = 1; y < ROWS; y++) { g.moveTo(0, y * c); g.lineTo(this.W, y * c); }
      g.stroke();
    }
    // decorations on free cells (grass tufts, pebbles, ...)
    this.decorate(g);
    // wall shadows first, then walls
    const wall = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS && l.walls[y * COLS + x] === 1;
    if (t.shadow && !t.pixel) {
      g.fillStyle = t.shadow;
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (wall(x, y)) {
        g.fillRect(x * c + c * 0.14, y * c + c * 0.2, c, c);
      }
    }
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (wall(x, y)) this.drawWall(g, gl, x, y, wall);
    // wrap-around levels: dashed glowing edges show that you can go through
    if (l.wrap) {
      g.save();
      g.strokeStyle = rgba(t.accent, 0.55);
      g.lineWidth = c * 0.12;
      g.setLineDash([c * 0.5, c * 0.5]);
      g.strokeRect(c * 0.06, c * 0.06, this.W - c * 0.12, this.H - c * 0.12);
      g.restore();
    }
    this.bgDirty = false;
  }

  decorate(g) {
    const { theme: t, level: l, cell: c } = this;
    const r = rng(l.n * 31 + 7);
    const style = t.wall.style;
    for (let i = 0; i < 46; i++) {
      const x = r.int(COLS), y = r.int(ROWS);
      if (l.walls[y * COLS + x]) continue;
      const px = (x + 0.2 + r() * 0.6) * c, py = (y + 0.2 + r() * 0.6) * c;
      g.globalAlpha = 0.22;
      if (style === 'stone' || style === 'candy') { // grass tufts / sprinkles
        g.strokeStyle = style === 'candy' ? ['#ff8fc8', '#7ff3ff', '#ffe066'][i % 3] : shade(t.board[0], -0.35);
        g.lineWidth = c * 0.05;
        g.lineCap = 'round';
        g.beginPath();
        for (let k = -1; k <= 1; k++) { g.moveTo(px + k * c * 0.08, py); g.lineTo(px + k * c * 0.12, py - c * 0.18); }
        g.stroke();
      } else if (style === 'sand') { // ripples
        g.strokeStyle = shade(t.board[0], -0.2);
        g.lineWidth = c * 0.04;
        g.beginPath();
        g.arc(px, py + c * 0.3, c * 0.3, -2.4, -0.7);
        g.stroke();
      } else if (style === 'ice') { // frost
        g.fillStyle = '#ffffff';
        g.globalAlpha = 0.6;
        g.beginPath();
        g.arc(px, py, c * 0.04, 0, TAU);
        g.fill();
      } else if (style === 'coral' || style === 'neon' || style === 'lava') { // sea grass / circuit dots / embers
        g.fillStyle = style === 'neon' ? t.wall.glow2 : style === 'lava' ? '#ff6a2a' : '#7ff6ff';
        g.globalAlpha = 0.12;
        g.beginPath();
        g.arc(px, py, c * 0.08, 0, TAU);
        g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  drawWall(g, gl, x, y, wall) {
    const { theme: t, cell: c } = this;
    const w = t.wall;
    const n = wall(x, y - 1), s = wall(x, y + 1), e = wall(x + 1, y), wv = wall(x - 1, y);
    const r = c * 0.28;
    const rad = [!n && !wv ? r : 0, !n && !e ? r : 0, !s && !e ? r : 0, !s && !wv ? r : 0];
    const px = x * c, py = y * c;
    if (w.style === 'pixel') {
      const i = c * 0.1;
      g.fillStyle = w.base;
      g.fillRect(px + i, py + i, c - 2 * i, c - 2 * i);
      return;
    }
    if (w.style === 'plain') {
      g.fillStyle = w.base;
      roundRect(g, px, py, c, c, rad);
      g.fill();
      return;
    }
    // body with vertical gradient
    const grad = g.createLinearGradient(px, py, px, py + c);
    grad.addColorStop(0, w.style === 'neon' ? w.base : shade(w.base, 0.12));
    grad.addColorStop(1, w.style === 'neon' ? w.lo : shade(w.base, -0.12));
    g.fillStyle = grad;
    roundRect(g, px, py, c, c, rad);
    g.fill();
    // lighter top edge where open to the north, darker bottom lip
    if (!n && w.style !== 'neon') {
      g.fillStyle = rgba(w.hi, w.style === 'ice' ? 0.8 : 0.55);
      roundRect(g, px + c * 0.08, py + c * 0.06, c * 0.84, c * 0.16, [rad[0] * 0.6, rad[1] * 0.6, c * 0.05, c * 0.05]);
      g.fill();
    }
    if (!s && w.style !== 'neon') {
      g.fillStyle = rgba(w.lo, 0.6);
      g.fillRect(px + (rad[3] ? c * 0.15 : 0), py + c * 0.84, c - (rad[3] ? c * 0.15 : 0) - (rad[2] ? c * 0.15 : 0), c * 0.16);
    }
    const r2 = rng(x * 73 + y * 151 + 5);
    switch (w.style) {
      case 'stone':
        g.fillStyle = rgba(w.lo, 0.35);
        for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(px + c * (0.2 + r2() * 0.6), py + c * (0.3 + r2() * 0.5), c * (0.04 + r2() * 0.05), 0, TAU); g.fill(); }
        break;
      case 'sand':
        g.strokeStyle = rgba(w.hi, 0.35);
        g.lineWidth = c * 0.05;
        g.beginPath();
        g.moveTo(px + c * 0.1, py + c * 0.5);
        g.quadraticCurveTo(px + c * 0.5, py + c * (0.35 + r2() * 0.2), px + c * 0.9, py + c * 0.55);
        g.stroke();
        break;
      case 'ice':
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = c * 0.05;
        g.beginPath();
        g.moveTo(px + c * 0.25, py + c * 0.75);
        g.lineTo(px + c * 0.55, py + c * 0.4);
        if (r2() > 0.5) { g.moveTo(px + c * 0.5, py + c * 0.8); g.lineTo(px + c * 0.72, py + c * 0.55); }
        g.stroke();
        break;
      case 'coral':
        g.fillStyle = rgba(w.hi, 0.7);
        for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(px + c * (0.2 + r2() * 0.6), py + c * (0.25 + r2() * 0.55), c * 0.06, 0, TAU); g.fill(); }
        break;
      case 'candy':
        g.save();
        roundRect(g, px, py, c, c, rad);
        g.clip();
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = c * 0.16;
        g.beginPath();
        for (let k = -1; k < 3; k++) { g.moveTo(px + k * c * 0.5, py + c); g.lineTo(px + k * c * 0.5 + c, py); }
        g.stroke();
        g.restore();
        break;
      case 'lava': {
        // glowing cracks, on the glow layer too (it pulses)
        const seed = x * 73 + y * 151 + 5;
        const crack = (ctx, alpha) => {
          const rr = rng(seed);
          ctx.strokeStyle = rgba(w.glow, alpha);
          ctx.lineWidth = c * 0.07;
          ctx.lineCap = 'round';
          ctx.beginPath();
          let cx = px + c * (0.15 + rr() * 0.2), cy = py + c * (0.2 + rr() * 0.6);
          ctx.moveTo(cx, cy);
          for (let i = 0; i < 3; i++) { cx += c * (0.15 + rr() * 0.15); cy += c * (rr() - 0.5) * 0.4; ctx.lineTo(cx, cy); }
          ctx.stroke();
        };
        crack(g, 0.85);
        gl.shadowColor = w.glow;
        gl.shadowBlur = c * 0.6;
        crack(gl, 1);
        this.hasGlow = true;
        break;
      }
      case 'neon': {
        // neon tubes along exposed edges
        const edge = (ctx, color, width) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.lineCap = 'round';
          ctx.beginPath();
          const i = c * 0.12;
          if (!n) { ctx.moveTo(px + (wv ? 0 : i), py + i); ctx.lineTo(px + c - (e ? 0 : i), py + i); }
          if (!s) { ctx.moveTo(px + (wv ? 0 : i), py + c - i); ctx.lineTo(px + c - (e ? 0 : i), py + c - i); }
          if (!wv) { ctx.moveTo(px + i, py + (n ? 0 : i)); ctx.lineTo(px + i, py + c - (s ? 0 : i)); }
          if (!e) { ctx.moveTo(px + c - i, py + (n ? 0 : i)); ctx.lineTo(px + c - i, py + c - (s ? 0 : i)); }
          ctx.stroke();
        };
        const col = (x + y) % 7 === 0 ? w.glow2 : w.glow;
        edge(g, mix(col, '#ffffff', 0.4), c * 0.07);
        gl.shadowColor = col;
        gl.shadowBlur = c * 0.7;
        edge(gl, col, c * 0.12);
        this.hasGlow = true;
        break;
      }
    }
  }

  // --- ambient weather ---------------------------------------------------------------

  makeAmbient() {
    const kind = this.theme?.ambient || 'none';
    this.ambient = [];
    if (kind === 'none') return;
    for (let i = 0; i < 28; i++) this.ambient.push(this.newMote(kind, true));
  }

  newMote(kind, anywhere) {
    const up = kind === 'bubbles' || kind === 'embers' || kind === 'sparks';
    return {
      kind, x: Math.random() * COLS, y: anywhere ? Math.random() * ROWS : (up ? ROWS + 1 : -1),
      vx: (Math.random() - 0.5) * (kind === 'sand' ? 0.4 : 0.6) + (kind === 'sand' ? 2.2 : kind === 'petals' ? 0.6 : 0),
      vy: up ? -(0.6 + Math.random() * 1.2) : 0.5 + Math.random() * 0.9,
      s: 0.05 + Math.random() * 0.1, ph: Math.random() * TAU, rot: Math.random() * TAU,
    };
  }

  drawAmbient(ctx, dt) {
    if (!this.ambient.length || this.fx.level === 'off' || this.opts.reducedMotion) return;
    const c = this.cell;
    for (let i = 0; i < this.ambient.length; i++) {
      const m = this.ambient[i];
      m.ph += dt * 2;
      m.x += (m.vx + Math.sin(m.ph) * 0.3) * dt;
      m.y += m.vy * dt;
      m.rot += dt;
      if (m.y < -2 || m.y > ROWS + 2 || m.x < -2 || m.x > COLS + 2) { this.ambient[i] = this.newMote(m.kind, false); if (m.kind === 'sand') this.ambient[i].x = -1 - Math.random() * 4, this.ambient[i].y = Math.random() * ROWS; continue; }
      const x = m.x * c, y = m.y * c, s = m.s * c;
      switch (m.kind) {
        case 'petals':
          ctx.fillStyle = 'rgba(255,190,220,0.7)';
          ctx.save(); ctx.translate(x, y); ctx.rotate(m.rot); ctx.beginPath(); ctx.ellipse(0, 0, s * 1.4, s * 0.7, 0, 0, TAU); ctx.fill(); ctx.restore();
          break;
        case 'sand':
          ctx.fillStyle = 'rgba(255,240,200,0.55)'; ctx.fillRect(x, y, s * 0.6, s * 0.6);
          break;
        case 'snow':
          ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(x, y, s * 0.8, 0, TAU); ctx.fill();
          break;
        case 'bubbles':
          ctx.strokeStyle = 'rgba(180,250,255,0.55)'; ctx.lineWidth = Math.max(1, s * 0.25); ctx.beginPath(); ctx.arc(x, y, s * 1.4, 0, TAU); ctx.stroke();
          break;
        case 'embers':
          ctx.fillStyle = `rgba(255,${120 + Math.round(Math.sin(m.ph * 3) * 60)},40,0.8)`; ctx.beginPath(); ctx.arc(x, y, s * 0.6, 0, TAU); ctx.fill();
          break;
        case 'sparks':
          ctx.fillStyle = i % 2 ? 'rgba(54,230,255,0.7)' : 'rgba(255,59,212,0.7)'; ctx.fillRect(x, y, s * 0.5, s * 1.6);
          break;
      }
    }
  }

  // --- frame ------------------------------------------------------------------------------

  frame(game, dt, menu = false) {
    this.time += dt;
    if (this.bgDirty) this.drawBackground();
    const ctx = this.ctx, c = this.cell;
    this.fx.update(dt);
    const [sx, sy] = this.fx.offset();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.setTransform(1, 0, 0, 1, sx * c, sy * c);
    ctx.drawImage(this.bg, 0, 0);
    if (this.hasGlow) {
      ctx.globalAlpha = this.opts.reducedMotion ? 0.7 : 0.55 + 0.45 * Math.sin(this.time * 2.2);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this.glow, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    if (!game) return;
    this.drawPortals(ctx, game);
    this.drawFruit(ctx, game);
    this.drawMovers(ctx, game);
    this.drawWorm(ctx, game);
    this.fx.draw(ctx, c);
    this.drawAmbient(ctx, dt);
    if (!menu) this.drawPhase(ctx, game);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.fx.drawFlash(ctx, this.W, this.H);
  }

  drawPortals(ctx, game) {
    const c = this.cell;
    for (const p of game.level.portals) {
      for (const [end, k] of [[p.a, 1], [p.b, -1]]) {
        const x = (end.x + 0.5) * c, y = (end.y + 0.5) * c;
        const g = ctx.createRadialGradient(x, y, 0, x, y, c * 0.62);
        g.addColorStop(0, `hsla(${p.hue},100%,92%,1)`);
        g.addColorStop(0.35, `hsla(${p.hue},100%,60%,0.95)`);
        g.addColorStop(0.75, `hsla(${p.hue + 40},90%,35%,0.6)`);
        g.addColorStop(1, `hsla(${p.hue + 40},90%,30%,0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, c * 0.62, 0, TAU);
        ctx.fill();
        ctx.lineWidth = c * 0.07;
        ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
          const a = this.time * 3 * k + i * TAU / 3;
          ctx.strokeStyle = `hsla(${p.hue + i * 20},100%,85%,0.9)`;
          ctx.beginPath();
          ctx.arc(x, y, c * (0.26 + i * 0.08), a, a + 1.6);
          ctx.stroke();
        }
      }
    }
  }

  drawFruit(ctx, game) {
    const c = this.cell, t = this.time;
    const tint = this.theme.fruitTint;
    const items = [];
    if (game.fruit) items.push({ ...game.fruit, bonus: false });
    if (game.bonus) items.push({ ...game.bonus, kind: 'star', bonus: true });
    for (const f of items) {
      const age = game.time - f.born;
      const pop = this.opts.reducedMotion ? 1 : easeOutElastic(Math.min(1, age / 0.7));
      const bob = this.opts.reducedMotion ? 0 : Math.sin(t * 3 + f.x) * c * 0.05;
      const x = (f.x + 0.5) * c, y = (f.y + 0.5) * c;
      // soft shadow
      if (!tint) {
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.beginPath();
        ctx.ellipse(x, y + c * 0.36, c * 0.3 * pop, c * 0.09 * pop, 0, 0, TAU);
        ctx.fill();
      }
      if (f.bonus) {
        const frac = Math.max(0, f.left / f.life);
        if (frac < 0.3 && Math.floor(t * 8) % 2) continue; // blink before it vanishes
        const glow = ctx.createRadialGradient(x, y, 0, x, y, c * 0.9);
        glow.addColorStop(0, 'rgba(255,230,120,0.55)');
        glow.addColorStop(1, 'rgba(255,200,0,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, c * 0.9, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,215,64,0.9)';
        ctx.lineWidth = c * 0.07;
        ctx.beginPath();
        ctx.arc(x, y, c * 0.58, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
        ctx.stroke();
      }
      const size = c * (f.bonus ? 1.15 : 1.08) * pop * (1 + (this.opts.reducedMotion ? 0 : Math.sin(t * 4) * 0.03));
      const img = sprite(f.kind, c * 1.1, tint);
      ctx.save();
      ctx.translate(x, y + bob);
      if (f.bonus && !this.opts.reducedMotion) ctx.rotate(Math.sin(t * 2) * 0.25);
      ctx.drawImage(img, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }

  drawMovers(ctx, game) {
    const c = this.cell;
    const pixel = this.theme.pixel;
    for (const m of game.movers) {
      const p = game.moverXY(m);
      const x = (p.x + 0.5) * c, y = (p.y + 0.5) * c;
      const ang = Math.atan2(p.dy, p.dx);
      if (pixel) {
        ctx.fillStyle = this.theme.wall.base;
        const s = c * 0.7;
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
        ctx.clearRect(x - s * 0.2, y - s * 0.2, s * 0.4, s * 0.4);
        continue;
      }
      ctx.save();
      ctx.translate(x, y + c * 0.1);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(0, c * 0.25, c * 0.36, c * 0.12, 0, 0, TAU);
      ctx.fill();
      ctx.translate(0, -c * 0.1);
      ctx.rotate(ang);
      // legs
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = c * 0.05;
      ctx.lineCap = 'round';
      const wig = Math.sin(this.time * 18) * c * 0.06;
      for (let i = -1; i <= 1; i++) {
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(i * c * 0.14, side * c * 0.15);
          ctx.lineTo(i * c * 0.16 + (side * i % 2 ? wig : -wig), side * c * 0.36);
          ctx.stroke();
        }
      }
      // shell
      const g = ctx.createRadialGradient(-c * 0.1, -c * 0.12, c * 0.02, 0, 0, c * 0.38);
      g.addColorStop(0, '#ff8a80');
      g.addColorStop(0.5, '#e53935');
      g.addColorStop(1, '#7f0000');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(-c * 0.02, 0, c * 0.33, c * 0.27, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = '#3a0000';
      ctx.lineWidth = c * 0.03;
      ctx.beginPath();
      ctx.moveTo(c * 0.2, 0);
      ctx.lineTo(-c * 0.33, 0);
      ctx.stroke();
      ctx.fillStyle = '#1a0a0a';
      for (const [dx, dy] of [[-0.12, -0.12], [-0.12, 0.12], [0.05, -0.14], [0.05, 0.14], [-0.24, 0]]) {
        ctx.beginPath();
        ctx.arc(dx * c, dy * c, c * 0.045, 0, TAU);
        ctx.fill();
      }
      // head and eyes
      ctx.fillStyle = '#1a1a1a';
      ctx.beginPath();
      ctx.arc(c * 0.3, 0, c * 0.12, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#fff';
      for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(c * 0.36, s * c * 0.06, c * 0.035, 0, TAU); ctx.fill(); }
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.ellipse(-c * 0.12, -c * 0.12, c * 0.1, c * 0.05, -0.3, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  // wormPoints returns the interpolated cell positions of the worm, head first.
  wormPoints(game) {
    const a = this.theme.pixel ? 1 : game.alpha;
    const out = [];
    const prev = game.prev, body = game.body;
    for (let i = 0; i < body.length; i++) {
      const b = body[i], p = prev[Math.min(i, prev.length - 1)] || b;
      const jump = Math.abs(b.x - p.x) + Math.abs(b.y - p.y) > 1;
      if (jump) {
        // crossing a portal or the edge: slide out of the far side
        out.push({ x: b.x, y: b.y, cut: true });
      } else out.push({ x: p.x + (b.x - p.x) * a, y: p.y + (b.y - p.y) * a });
    }
    return out;
  }

  skinColor(u, arc) {
    const s = this.skin;
    switch (s.pattern) {
      case 'solid': return s.a;
      case 'stripes': return Math.floor(arc / 0.9) % 2 ? s.b : s.a;
      case 'spots': return s.a;
      case 'rainbow': return `hsl(${Math.round((arc * 22 - this.time * 90) % 360 + 360) % 360},90%,58%)`;
      default: return mix(s.a, s.b, Math.min(1, u * 1.15));
    }
  }

  drawWorm(ctx, game) {
    const c = this.cell;
    const pts = this.wormPoints(game);
    if (!pts.length) return;
    const dying = game.phase === PHASE.DYING || game.phase === PHASE.OVER;
    const clear = game.phase === PHASE.CLEAR;
    const dk = game.phase === PHASE.OVER ? 1 : dying ? Math.min(1, game.phaseTime / 1.0) : 0;

    if (this.theme.pixel) { // classic blocky LCD worm
      ctx.fillStyle = this.skin.a;
      const i = c * 0.08;
      game.body.forEach((b, k) => {
        if (game.phase === PHASE.DYING && Math.floor(game.phaseTime * 8) % 2) return;
        ctx.fillRect(b.x * c + i, b.y * c + i, c - 2 * i, c - 2 * i);
        if (k === 0) { ctx.clearRect(b.x * c + c * 0.3, b.y * c + c * 0.3, c * 0.15, c * 0.15); }
      });
      return;
    }

    // sample the centre line every `step` cells, tail to head
    const runs = [];
    let run = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      if (run.length) {
        const q = run[run.length - 1];
        if (p.cut || Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > 1.01) { runs.push(run); run = []; }
      }
      run.push({ ...p, i });
    }
    runs.push(run);
    const total = pts.length;
    const step = 0.2;
    const samples = [];
    for (const r of runs) {
      for (let k = 0; k < r.length; k++) {
        const p = r[k], q = r[k + 1];
        if (!q) { samples.push({ x: p.x, y: p.y, i: p.i }); break; }
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        const n = Math.max(1, Math.ceil(d / step));
        for (let s = 0; s < n; s++) {
          const f = s / n;
          samples.push({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, i: p.i - f * (p.i - q.i) });
        }
      }
    }
    const radius = (fi) => {
      const u = fi / Math.max(1, total - 1);
      const tail = u > 0.7 ? 1 - (u - 0.7) / 0.3 * 0.45 : 1;
      return c * 0.4 * tail;
    };
    const cx = (s) => (s.x + 0.5) * c;
    const cy = (s) => (s.y + 0.5) * c;

    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    for (const s of samples) { const r = radius(s.i); ctx.moveTo(cx(s) + c * 0.07 + r, cy(s) + c * 0.12); ctx.arc(cx(s) + c * 0.07, cy(s) + c * 0.12, r, 0, TAU); }
    ctx.fill();
    // glow when the level is cleared
    if (clear && !this.opts.reducedMotion) {
      ctx.save();
      ctx.shadowColor = this.theme.accent;
      ctx.shadowBlur = c * (0.6 + 0.4 * Math.sin(this.time * 10));
      ctx.fillStyle = this.theme.accent;
      ctx.beginPath();
      for (const s of samples) { const r = radius(s.i) + c * 0.06; ctx.moveTo(cx(s) + r, cy(s)); ctx.arc(cx(s), cy(s), r, 0, TAU); }
      ctx.fill();
      ctx.restore();
    }
    // outline
    const base = this.skin.pattern === 'rainbow' ? '#333344' : this.skin.b;
    ctx.fillStyle = shade(base, -0.45);
    ctx.beginPath();
    for (const s of samples) { const r = radius(s.i) + c * 0.05; ctx.moveTo(cx(s) + r, cy(s)); ctx.arc(cx(s), cy(s), r, 0, TAU); }
    ctx.fill();
    // body colours, batched while the colour stays the same
    let last = null;
    ctx.beginPath();
    for (const s of samples) {
      const u = s.i / Math.max(1, total - 1);
      let col = this.skinColor(u, total - 1 - s.i);
      if (dying && u < dk) col = mix(typeof col === 'string' && col.startsWith('#') ? col : '#888888', '#8a8a8a', 0.8);
      if (col !== last) { if (last) ctx.fill(); ctx.fillStyle = col; ctx.beginPath(); last = col; }
      const r = radius(s.i);
      ctx.moveTo(cx(s) + r, cy(s));
      ctx.arc(cx(s), cy(s), r, 0, TAU);
    }
    ctx.fill();
    // spots
    if (this.skin.pattern === 'spots') {
      ctx.fillStyle = this.skin.b;
      ctx.beginPath();
      for (let k = 2; k < pts.length; k += 2) {
        const p = pts[k];
        const r = c * 0.11;
        ctx.moveTo((p.x + 0.5) * c + r, (p.y + 0.5) * c);
        ctx.arc((p.x + 0.5) * c, (p.y + 0.5) * c, r, 0, TAU);
      }
      ctx.fill();
    }
    // segment rings give a worm-like texture
    ctx.strokeStyle = 'rgba(0,0,0,0.10)';
    ctx.lineWidth = c * 0.04;
    ctx.beginPath();
    for (let k = 1; k < pts.length; k++) {
      const p = pts[k], q = pts[k - 1];
      if (Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > 1.01) continue;
      const r = radius(k) * 0.85;
      const ang = Math.atan2(q.y - p.y, q.x - p.x) + Math.PI / 2;
      const mx = (p.x + 0.5) * c, my = (p.y + 0.5) * c;
      ctx.moveTo(mx + Math.cos(ang) * r, my + Math.sin(ang) * r);
      ctx.lineTo(mx - Math.cos(ang) * r, my - Math.sin(ang) * r);
    }
    ctx.stroke();
    // highlight
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    for (let k = 0; k < samples.length; k += 2) {
      const s = samples[k];
      const r = radius(s.i) * 0.35;
      ctx.moveTo(cx(s) - c * 0.12 + r, cy(s) - c * 0.14);
      ctx.arc(cx(s) - c * 0.12, cy(s) - c * 0.14, r, 0, TAU);
    }
    ctx.fill();
    this.drawHead(ctx, game, pts, dying);
  }

  drawHead(ctx, game, pts, dying) {
    const c = this.cell;
    const h = pts[0];
    let dx = DIRS[game.dir].x, dy = DIRS[game.dir].y;
    if (pts[1] && !h.cut) {
      const ddx = h.x - pts[1].x, ddy = h.y - pts[1].y;
      const d = Math.hypot(ddx, ddy);
      if (d > 0.05 && d < 1.5) { dx = ddx / d; dy = ddy / d; }
    }
    const x = (h.x + 0.5) * c, y = (h.y + 0.5) * c;
    const ang = Math.atan2(dy, dx);
    const col = this.skinColor(0, pts.length - 1);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    // head bulb
    const g = ctx.createRadialGradient(-c * 0.1, -c * 0.15, c * 0.05, 0, 0, c * 0.5);
    const solid = col.startsWith('#') ? col : '#ff6060';
    g.addColorStop(0, shade(solid, 0.35));
    g.addColorStop(0.6, solid);
    g.addColorStop(1, shade(solid, -0.25));
    ctx.fillStyle = shade(this.skin.pattern === 'rainbow' ? '#333344' : this.skin.b, -0.45);
    ctx.beginPath();
    ctx.ellipse(c * 0.04, 0, c * 0.52, c * 0.49, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(c * 0.04, 0, c * 0.47, c * 0.44, 0, 0, TAU);
    ctx.fill();
    // mouth opens when food is right ahead
    const food = game.fruit || game.bonus;
    let open = 0;
    if (food && !dying) {
      const fx = food.x - game.head.x, fy = food.y - game.head.y;
      const ahead = fx * DIRS[game.dir].x + fy * DIRS[game.dir].y;
      const side = Math.abs(fx * DIRS[game.dir].y - fy * DIRS[game.dir].x);
      if (ahead > 0 && ahead <= 2.2 && side < 1) open = 1 - (ahead - 1) / 1.5;
    }
    if (open > 0) {
      ctx.fillStyle = '#5a1020';
      ctx.beginPath();
      ctx.ellipse(c * 0.32, 0, c * 0.12 * open + c * 0.03, c * 0.2 * open + c * 0.02, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ff6f91';
      ctx.beginPath();
      ctx.ellipse(c * 0.3, c * 0.05 * open, c * 0.06 * open, c * 0.08 * open, 0, 0, TAU);
      ctx.fill();
    } else if (!dying) {
      ctx.strokeStyle = 'rgba(60,10,20,0.6)';
      ctx.lineWidth = c * 0.04;
      ctx.beginPath();
      ctx.arc(c * 0.18, 0, c * 0.16, -0.7, 0.7);
      ctx.stroke();
    }
    // cheeks
    ctx.fillStyle = 'rgba(255,120,150,0.35)';
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(c * 0.12, s * c * 0.3, c * 0.09, c * 0.06, 0, 0, TAU); ctx.fill(); }
    // eyes
    if (this.opts.eyes) {
      this.blinkT -= 1 / 60;
      if (this.blinkT <= 0) { this.blink = 0.15; this.blinkT = 2 + Math.random() * 3; }
      if (this.blink > 0) this.blink -= 1 / 60;
      const lid = this.blink > 0 ? 0.15 : 1;
      // pupils look at the food
      let lx = 0.6, ly = 0;
      if (food) {
        const fx = food.x - h.x, fy = food.y - h.y;
        const la = Math.atan2(fy, fx) - ang;
        lx = Math.cos(la); ly = Math.sin(la);
      }
      for (const s of [-1, 1]) {
        const ex = c * 0.05, ey = s * c * 0.2;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(ex, ey, c * 0.15, c * 0.15 * lid, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.3)';
        ctx.lineWidth = c * 0.025;
        ctx.stroke();
        if (dying) {
          ctx.strokeStyle = '#222';
          ctx.lineWidth = c * 0.045;
          ctx.beginPath();
          ctx.moveTo(ex - c * 0.07, ey - c * 0.07); ctx.lineTo(ex + c * 0.07, ey + c * 0.07);
          ctx.moveTo(ex + c * 0.07, ey - c * 0.07); ctx.lineTo(ex - c * 0.07, ey + c * 0.07);
          ctx.stroke();
        } else if (lid > 0.5) {
          ctx.fillStyle = '#1b1b2f';
          ctx.beginPath();
          ctx.arc(ex + lx * c * 0.06, ey + ly * c * 0.06, c * 0.075, 0, TAU);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(ex + lx * c * 0.06 - c * 0.025, ey + ly * c * 0.06 - c * 0.03, c * 0.025, 0, TAU);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  drawPhase(ctx, game) {
    const c = this.cell;
    if (game.phase !== PHASE.INTRO) return;
    const left = 2.2 - game.phaseTime;
    const label = left > 1.4 ? t('READY') : left > 0.7 ? t('SET') : t('GO!');
    const k = ((2.2 - left) % 0.75) / 0.75;
    const scale = this.opts.reducedMotion ? 1 : easeOutBack(Math.min(1, k * 2.5));
    ctx.save();
    ctx.translate(this.W / 2, this.H / 2);
    ctx.scale(scale, scale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${Math.round(c * 2.6)}px Orbitron, system-ui, sans-serif`;
    ctx.lineWidth = c * 0.3;
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.globalAlpha = Math.min(1, (1 - k) * 3);
    ctx.strokeText(label, 0, 0);
    const g = ctx.createLinearGradient(0, -c, 0, c);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, this.theme.accent);
    ctx.fillStyle = g;
    ctx.fillText(label, 0, 0);
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}

function roundRect(g, x, y, w, h, r) {
  const [tl, tr, br, bl] = r;
  g.beginPath();
  g.moveTo(x + tl, y);
  g.lineTo(x + w - tr, y);
  tr ? g.arcTo(x + w, y, x + w, y + tr, tr) : g.lineTo(x + w, y);
  g.lineTo(x + w, y + h - br);
  br ? g.arcTo(x + w, y + h, x + w - br, y + h, br) : g.lineTo(x + w, y + h);
  g.lineTo(x + bl, y + h);
  bl ? g.arcTo(x, y + h, x, y + h - bl, bl) : g.lineTo(x, y + h);
  g.lineTo(x, y + tl);
  tl ? g.arcTo(x, y, x + tl, y, tl) : g.lineTo(x, y);
  g.closePath();
}

// drawThumb draws a small preview of a level (level select).
export function drawThumb(canvas, level, theme) {
  const g = canvas.getContext('2d');
  const c = canvas.width / COLS;
  g.fillStyle = theme.board[0];
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = theme.wall.style === 'neon' ? theme.wall.glow : theme.wall.base;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (level.walls[y * COLS + x]) g.fillRect(x * c, y * c, c + 0.5, c + 0.5);
  for (const p of level.portals) for (const e of [p.a, p.b]) { g.fillStyle = `hsl(${p.hue},100%,60%)`; g.beginPath(); g.arc((e.x + 0.5) * c, (e.y + 0.5) * c, c * 0.7, 0, TAU); g.fill(); }
  g.fillStyle = 'rgba(229,57,53,0.55)';
  for (const m of level.movers) for (const [x, y] of m.cells) g.fillRect(x * c + c * 0.3, y * c + c * 0.3, c * 0.4, c * 0.4);
  if (level.wrap) { g.strokeStyle = theme.accent; g.setLineDash([c * 2, c * 2]); g.lineWidth = c * 0.6; g.strokeRect(c * 0.3, c * 0.3, canvas.width - c * 0.6, canvas.height - c * 0.6); }
}

// drawLogoWorm draws a wiggling worm for the title screen.
export function drawLogoWorm(canvas, skin, t) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  const n = 40, r = H * 0.16;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    pts.push({ x: W * 0.08 + u * W * 0.8, y: H * 0.5 + Math.sin(u * 7 - t * 4) * H * 0.18 * (0.4 + u * 0.6), u });
  }
  const col = (u) => (skin.pattern === 'stripes' ? (Math.floor(u * 9) % 2 ? skin.b : skin.a)
    : skin.pattern === 'rainbow' ? `hsl(${(u * 300 + t * 90) % 360},90%,58%)` : skin.pattern === 'solid' || skin.pattern === 'spots' ? skin.a : mix(skin.b, skin.a, u));
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (const p of pts) { g.beginPath(); g.arc(p.x + 4, p.y + 7, r * (0.6 + p.u * 0.4), 0, TAU); g.fill(); }
  g.fillStyle = shade(skin.pattern === 'rainbow' ? '#333344' : skin.b, -0.45);
  for (const p of pts) { g.beginPath(); g.arc(p.x, p.y, r * (0.6 + p.u * 0.4) + 3, 0, TAU); g.fill(); }
  for (const p of pts) { g.fillStyle = col(p.u); g.beginPath(); g.arc(p.x, p.y, r * (0.6 + p.u * 0.4), 0, TAU); g.fill(); }
  const h = pts[n - 1];
  g.fillStyle = 'rgba(255,255,255,0.25)';
  for (const p of pts) { g.beginPath(); g.arc(p.x - r * 0.25, p.y - r * 0.3, r * 0.3 * (0.6 + p.u * 0.4), 0, TAU); g.fill(); }
  // eyes
  for (const s of [-1, 1]) {
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(h.x + r * 0.2, h.y + s * r * 0.42, r * 0.34, 0, TAU); g.fill();
    g.fillStyle = '#1b1b2f';
    g.beginPath(); g.arc(h.x + r * 0.32, h.y + s * r * 0.42, r * 0.17, 0, TAU); g.fill();
  }
  g.strokeStyle = 'rgba(60,10,20,0.7)';
  g.lineWidth = r * 0.12;
  g.beginPath(); g.arc(h.x + r * 0.45, h.y, r * 0.3, -0.8, 0.8); g.stroke();
}

export { hexToRgb };
