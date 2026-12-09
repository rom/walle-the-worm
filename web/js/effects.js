// Particle effects, floating texts, shock-wave rings, screen shake and
// flashes. Positions are in cell units; draw() scales by the cell size.
export class Effects {
  constructor() {
    this.parts = [];
    this.texts = [];
    this.rings = [];
    this.shakeT = 0;
    this.shakeAmp = 0;
    this.flashT = 0;
    this.flashColor = '#fff';
    this.flashA = 0;
    this.level = 'high'; // high, low, off
    this.shakeOn = true;
  }

  get mult() { return this.level === 'high' ? 1 : this.level === 'low' ? 0.4 : 0; }

  clear() { this.parts.length = 0; this.texts.length = 0; this.rings.length = 0; this.shakeT = 0; this.flashT = 0; }

  burst(x, y, colors, n = 18, speed = 5, opt = {}) {
    n = Math.round(n * this.mult);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.35 + Math.random() * 0.75);
      this.parts.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (opt.up || 0), life: 0, max: (opt.life || 0.7) * (0.6 + Math.random() * 0.6),
        size: (opt.size || 0.12) * (0.6 + Math.random() * 0.8), color: colors[i % colors.length], g: opt.gravity ?? 6,
        shape: opt.shape || 'dot', rot: Math.random() * 6, vr: (Math.random() - 0.5) * 14, drag: opt.drag ?? 2.2,
      });
    }
  }

  sparkle(x, y, color = '#fff8c4', n = 10) { this.burst(x, y, [color, '#ffffff'], n, 3, { shape: 'star', size: 0.16, gravity: -1, life: 0.9 }); }

  confetti(cols, rows, n = 120) {
    n = Math.round(n * this.mult);
    const colors = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93', '#ff7eb6', '#4cf2ff'];
    for (let i = 0; i < n; i++) {
      this.parts.push({
        x: Math.random() * cols, y: -1 - Math.random() * 4, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4,
        life: 0, max: 3 + Math.random() * 1.5, size: 0.18 + Math.random() * 0.12, color: colors[i % colors.length],
        g: 2.5, shape: 'confetti', rot: Math.random() * 6, vr: (Math.random() - 0.5) * 10, drag: 0.6,
      });
    }
  }

  text(x, y, str, color = '#fff', size = 0.7, opt = {}) {
    if (this.level === 'off' && !opt.always) return;
    this.texts.push({ x, y, str, color, size, life: 0, max: opt.life || 1.1, vy: opt.vy ?? -1.6 });
  }

  ring(x, y, color = '#fff', max = 1.6) {
    if (this.level === 'off') return;
    this.rings.push({ x, y, color, life: 0, max: 0.45, r: max });
  }

  shake(amp = 0.3, time = 0.35) { if (this.shakeOn) { this.shakeAmp = Math.max(this.shakeAmp, amp); this.shakeT = Math.max(this.shakeT, time); } }

  flash(color = '#fff', a = 0.5, t = 0.35) { this.flashColor = color; this.flashA = a; this.flashT = t; this.flashMax = t; }

  update(dt) {
    for (const p of this.parts) {
      p.life += dt;
      p.vx -= p.vx * p.drag * dt;
      p.vy -= p.vy * p.drag * dt;
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    this.parts = this.parts.filter((p) => p.life < p.max);
    for (const t of this.texts) { t.life += dt; t.y += t.vy * dt; t.vy *= 1 - 1.5 * dt; }
    this.texts = this.texts.filter((t) => t.life < t.max);
    for (const r of this.rings) r.life += dt;
    this.rings = this.rings.filter((r) => r.life < r.max);
    if (this.shakeT > 0) this.shakeT -= dt; else this.shakeAmp = 0;
    if (this.flashT > 0) this.flashT -= dt;
  }

  offset() {
    if (this.shakeT <= 0) return [0, 0];
    const a = this.shakeAmp * Math.min(1, this.shakeT / 0.2);
    return [(Math.random() - 0.5) * 2 * a, (Math.random() - 0.5) * 2 * a];
  }

  draw(ctx, cell) {
    for (const r of this.rings) {
      const k = r.life / r.max;
      ctx.globalAlpha = (1 - k) * 0.8;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = cell * 0.15 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(r.x * cell, r.y * cell, cell * (0.3 + r.r * easeOut(k)), 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const p of this.parts) {
      const k = p.life / p.max;
      ctx.globalAlpha = k < 0.7 ? 1 : (1 - k) / 0.3;
      ctx.fillStyle = p.color;
      const s = p.size * cell * (p.shape === 'confetti' ? 1 : 1 - k * 0.5);
      const x = p.x * cell, y = p.y * cell;
      if (p.shape === 'dot') {
        ctx.beginPath();
        ctx.arc(x, y, s, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === 'confetti') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.abs(Math.sin(p.rot * 1.3)) + 0.15);
        ctx.fillRect(-s / 2, -s / 3, s, s * 0.66);
        ctx.restore();
      } else if (p.shape === 'star') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.rot);
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4, rr = i % 2 ? s * 0.35 : s;
          ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (p.shape === 'square') {
        ctx.fillRect(x - s, y - s, s * 2, s * 2);
      }
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.texts) {
      const k = t.life / t.max;
      const pop = k < 0.15 ? easeOutBack(k / 0.15) : 1;
      ctx.globalAlpha = k < 0.7 ? 1 : (1 - k) / 0.3;
      ctx.font = `900 ${Math.round(cell * t.size * pop)}px Inter, system-ui, sans-serif`;
      ctx.lineWidth = Math.max(2, cell * 0.12);
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.strokeText(t.str, t.x * cell, t.y * cell);
      ctx.fillStyle = t.color;
      ctx.fillText(t.str, t.x * cell, t.y * cell);
    }
    ctx.globalAlpha = 1;
  }

  drawFlash(ctx, w, h) {
    if (this.flashT <= 0) return;
    ctx.globalAlpha = this.flashA * (this.flashT / this.flashMax);
    ctx.fillStyle = this.flashColor;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
  }
}

export function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
export function easeOutBack(t) { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
export function easeOutElastic(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI) / 3) + 1;
}
