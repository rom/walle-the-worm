// Fruit and item sprites, drawn once per size with canvas paths and
// gradients (no image files) and cached.
const cache = new Map();

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = Math.max(8, Math.ceil(size));
  return c;
}

function radial(ctx, x, y, r, stops) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  stops.forEach(([o, c]) => g.addColorStop(o, c));
  return g;
}

function shine(ctx, x, y, rx, ry, rot = -0.6, a = 0.55) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.scale(1, ry / rx);
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function leaf(ctx, x, y, len, rot, color = '#4caf50') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  const g = ctx.createLinearGradient(0, -len * 0.3, len, len * 0.3);
  g.addColorStop(0, color);
  g.addColorStop(1, '#1b5e20');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.5, -len * 0.45, len, 0);
  ctx.quadraticCurveTo(len * 0.5, len * 0.45, 0, 0);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = Math.max(1, len * 0.05);
  ctx.beginPath();
  ctx.moveTo(len * 0.1, 0);
  ctx.lineTo(len * 0.85, 0);
  ctx.stroke();
  ctx.restore();
}

function stem(ctx, x1, y1, x2, y2, w) {
  ctx.strokeStyle = '#6d4c2f';
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo((x1 + x2) / 2 + w, (y1 + y2) / 2, x2, y2);
  ctx.stroke();
}

const DRAW = {
  apple(ctx, s) {
    const c = s / 2, r = s * 0.36;
    ctx.fillStyle = radial(ctx, c, c + r * 0.1, r * 1.1, [[0, '#ff8a80'], [0.45, '#e53935'], [1, '#8e1414']]);
    ctx.beginPath();
    ctx.moveTo(c, c - r * 0.62);
    ctx.bezierCurveTo(c + r * 0.55, c - r * 1.1, c + r * 1.25, c - r * 0.45, c + r * 0.98, c + r * 0.35);
    ctx.bezierCurveTo(c + r * 0.78, c + r * 0.98, c + r * 0.3, c + r * 1.1, c, c + r * 0.92);
    ctx.bezierCurveTo(c - r * 0.3, c + r * 1.1, c - r * 0.78, c + r * 0.98, c - r * 0.98, c + r * 0.35);
    ctx.bezierCurveTo(c - r * 1.25, c - r * 0.45, c - r * 0.55, c - r * 1.1, c, c - r * 0.62);
    ctx.fill();
    stem(ctx, c, c - r * 0.55, c + r * 0.12, c - r * 1.05, s * 0.05);
    leaf(ctx, c + r * 0.1, c - r * 0.85, r * 0.75, -0.5);
    shine(ctx, c - r * 0.45, c - r * 0.2, r * 0.32, r * 0.2);
  },
  cherry(ctx, s) {
    const r = s * 0.2;
    const a = { x: s * 0.33, y: s * 0.66 }, b = { x: s * 0.66, y: s * 0.7 }, top = { x: s * 0.58, y: s * 0.16 };
    ctx.strokeStyle = '#5d7a2a';
    ctx.lineWidth = s * 0.04;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y - r * 0.8);
    ctx.quadraticCurveTo(a.x + s * 0.05, s * 0.3, top.x, top.y);
    ctx.moveTo(b.x, b.y - r * 0.8);
    ctx.quadraticCurveTo(b.x + s * 0.02, s * 0.35, top.x, top.y);
    ctx.stroke();
    leaf(ctx, top.x, top.y, s * 0.26, -0.2);
    for (const p of [a, b]) {
      ctx.fillStyle = radial(ctx, p.x, p.y, r * 1.1, [[0, '#ff6f91'], [0.5, '#d81b60'], [1, '#6a0b2a']]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      shine(ctx, p.x - r * 0.35, p.y - r * 0.35, r * 0.4, r * 0.25);
    }
  },
  orange(ctx, s) {
    const c = s / 2, r = s * 0.36;
    ctx.fillStyle = radial(ctx, c, c + s * 0.04, r * 1.1, [[0, '#ffd180'], [0.5, '#fb8c00'], [1, '#b34700']]);
    ctx.beginPath();
    ctx.arc(c, c + s * 0.04, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(160,70,0,0.18)';
    for (let i = 0; i < 26; i++) {
      const ang = i * 2.39996, d = r * 0.85 * Math.sqrt((i + 0.5) / 26);
      ctx.beginPath();
      ctx.arc(c + Math.cos(ang) * d, c + s * 0.04 + Math.sin(ang) * d, s * 0.012, 0, Math.PI * 2);
      ctx.fill();
    }
    leaf(ctx, c, c - r * 0.9, r * 0.7, -0.35);
    ctx.fillStyle = '#6d4c2f';
    ctx.beginPath();
    ctx.arc(c, c - r * 0.92, s * 0.03, 0, Math.PI * 2);
    ctx.fill();
    shine(ctx, c - r * 0.4, c - r * 0.25, r * 0.35, r * 0.22);
  },
  grape(ctx, s) {
    const r = s * 0.11;
    const pts = [[0.38, 0.36], [0.55, 0.34], [0.7, 0.4], [0.3, 0.52], [0.47, 0.5], [0.64, 0.55], [0.4, 0.67], [0.57, 0.7], [0.48, 0.84]];
    stem(ctx, s * 0.52, s * 0.3, s * 0.56, s * 0.12, s * 0.04);
    leaf(ctx, s * 0.55, s * 0.2, s * 0.25, -0.6, '#7cb342');
    for (const [x, y] of pts) {
      ctx.fillStyle = radial(ctx, x * s, y * s, r * 1.2, [[0, '#d1a3ff'], [0.5, '#8e24aa'], [1, '#3d0b55']]);
      ctx.beginPath();
      ctx.arc(x * s, y * s, r, 0, Math.PI * 2);
      ctx.fill();
      shine(ctx, x * s - r * 0.35, y * s - r * 0.35, r * 0.45, r * 0.3, -0.6, 0.6);
    }
  },
  strawberry(ctx, s) {
    const c = s / 2;
    ctx.fillStyle = radial(ctx, c, c, s * 0.42, [[0, '#ff8a80'], [0.5, '#f4334b'], [1, '#90101f']]);
    ctx.beginPath();
    ctx.moveTo(c, s * 0.9);
    ctx.bezierCurveTo(s * 0.18, s * 0.66, s * 0.12, s * 0.3, s * 0.32, s * 0.26);
    ctx.quadraticCurveTo(c, s * 0.2, s * 0.68, s * 0.26);
    ctx.bezierCurveTo(s * 0.88, s * 0.3, s * 0.82, s * 0.66, c, s * 0.9);
    ctx.fill();
    ctx.fillStyle = '#ffe082';
    for (let i = 0; i < 14; i++) {
      const row = Math.floor(i / 4), col = i % 4;
      const x = s * (0.32 + col * 0.12 + (row % 2) * 0.06), y = s * (0.38 + row * 0.12);
      if (Math.abs(x - c) > s * (0.3 - row * 0.06)) continue;
      ctx.beginPath();
      ctx.ellipse(x, y, s * 0.014, s * 0.024, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#43a047';
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.translate(c, s * 0.25);
      ctx.rotate(-Math.PI / 2 + (i - 2) * 0.55);
      ctx.beginPath();
      ctx.ellipse(s * 0.1, 0, s * 0.11, s * 0.035, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    shine(ctx, s * 0.36, s * 0.4, s * 0.1, s * 0.06);
  },
  lemon(ctx, s) {
    const c = s / 2;
    ctx.save();
    ctx.translate(c, c + s * 0.04);
    ctx.rotate(-0.35);
    ctx.fillStyle = radial(ctx, 0, 0, s * 0.42, [[0, '#fff9c4'], [0.5, '#fdd835'], [1, '#c79a00']]);
    ctx.beginPath();
    ctx.moveTo(-s * 0.42, 0);
    ctx.bezierCurveTo(-s * 0.3, -s * 0.36, s * 0.3, -s * 0.36, s * 0.42, 0);
    ctx.bezierCurveTo(s * 0.3, s * 0.36, -s * 0.3, s * 0.36, -s * 0.42, 0);
    ctx.fill();
    ctx.restore();
    leaf(ctx, c + s * 0.08, c - s * 0.24, s * 0.24, -0.9);
    shine(ctx, c - s * 0.12, c - s * 0.06, s * 0.14, s * 0.07);
  },
  star(ctx, s) {
    const c = s / 2, R = s * 0.44, r = s * 0.2;
    ctx.fillStyle = radial(ctx, c, c, R, [[0, '#fffde7'], [0.4, '#ffd740'], [1, '#ff8f00']]);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R;
      ctx.lineTo(c + Math.cos(a) * rr, c + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.lineWidth = s * 0.03;
    ctx.strokeStyle = '#e65100';
    ctx.stroke();
    ctx.fillStyle = '#5d3a00';
    ctx.beginPath();
    ctx.arc(c - s * 0.07, c, s * 0.03, 0, Math.PI * 2);
    ctx.arc(c + s * 0.07, c, s * 0.03, 0, Math.PI * 2);
    ctx.fill();
    shine(ctx, c - s * 0.1, c - s * 0.14, s * 0.14, s * 0.08);
  },
};

// sprite returns a cached canvas of the given kind and pixel size. With
// tint every opaque pixel becomes that colour (LCD theme).
export function sprite(kind, size, tint) {
  const key = kind + ':' + Math.round(size) + ':' + (tint || '');
  let c = cache.get(key);
  if (c) return c;
  c = canvas(size);
  const ctx = c.getContext('2d');
  (DRAW[kind] || DRAW.apple)(ctx, c.width);
  if (tint) {
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  if (cache.size > 200) cache.clear();
  cache.set(key, c);
  return c;
}

export const FRUIT_KINDS = ['apple', 'cherry', 'orange', 'grape', 'strawberry', 'lemon'];
