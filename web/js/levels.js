// The 30 levels of Walle the Worm, in six worlds of five levels.
//
// Every level is a 32 x 20 grid built by a small drawing API. A level may
// wrap around the edges (no border wall), connect cells with portals and
// have beetles ("movers") that patrol a path: a beetle that meets the
// worm's head is deadly, one that crosses the body bites off the tail.
import { N_ } from './i18n.js';

export const COLS = 32;
export const ROWS = 20;

export const WORLDS = [
  { id: 'meadow', name: N_('Mellow Meadow') },
  { id: 'desert', name: N_('Sunburnt Dunes') },
  { id: 'glacier', name: N_('Glimmering Glacier') },
  { id: 'abyss', name: N_('Azure Abyss') },
  { id: 'volcano', name: N_('Molten Mountain') },
  { id: 'neon', name: N_('Neon Nexus') },
];

class Grid {
  constructor() { this.c = new Uint8Array(COLS * ROWS); }
  in(x, y) { return x >= 0 && y >= 0 && x < COLS && y < ROWS; }
  set(x, y, v = 1) { if (this.in(x, y)) this.c[y * COLS + x] = v; return this; }
  get(x, y) { return this.in(x, y) ? this.c[y * COLS + x] : 1; }
  hl(x, y, n) { for (let i = 0; i < n; i++) this.set(x + i, y); return this; }
  vl(x, y, n) { for (let i = 0; i < n; i++) this.set(x, y + i); return this; }
  rect(x, y, w, h) { for (let j = 0; j < h; j++) this.hl(x, y + j, w); return this; }
  box(x, y, w, h) { this.hl(x, y, w).hl(x, y + h - 1, w).vl(x, y, h).vl(x + w - 1, y, h); return this; }
  clear(x, y, w = 1, h = 1) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, 0); return this; }
  border() { return this.box(0, 0, COLS, ROWS); }
  mirrorX() { for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS / 2; x++) if (this.get(x, y)) this.set(COLS - 1 - x, y); return this; }
  mirrorY() { for (let y = 0; y < ROWS / 2; y++) for (let x = 0; x < COLS; x++) if (this.get(x, y)) this.set(x, ROWS - 1 - y); return this; }
  shape(x, y, rows) { rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch === '#') this.set(x + i, y + j); })); return this; }
  diamond(cx, cy) { return this.set(cx, cy).set(cx - 1, cy).set(cx + 1, cy).set(cx, cy - 1).set(cx, cy + 1); }
}

// Level definitions. start = [x, y, direction]; movers have a path of
// waypoints (axis-aligned) walked back and forth, or around when loop is set.
const DEFS = [
  // --- world 1: Mellow Meadow ----------------------------------------------------
  { name: N_('First Wiggle'), start: [8, 10, 'right'], build: (g) => g.border() },
  { name: N_('Garden Beds'), start: [4, 10, 'right'],
    build: (g) => g.border().rect(6, 4, 3, 3).rect(23, 4, 3, 3).rect(6, 13, 3, 3).rect(23, 13, 3, 3) },
  { name: N_('Hedge Row'), start: [5, 10, 'right'],
    build: (g) => g.border().hl(4, 6, 11).hl(17, 6, 11).hl(4, 13, 11).hl(17, 13, 11) },
  { name: N_('Crossroads'), start: [5, 4, 'right'],
    build: (g) => g.border().rect(15, 3, 2, 5).rect(15, 12, 2, 5).rect(4, 9, 8, 2).rect(20, 9, 8, 2) },
  { name: N_('Round the Bend'), wrap: true, start: [3, 3, 'right'],
    build: (g) => g.box(10, 6, 12, 8).clear(15, 6, 2, 1).clear(15, 13, 2, 1).clear(10, 9, 1, 2).clear(21, 9, 1, 2)
      .set(0, 0).set(31, 0).set(0, 19).set(31, 19) },

  // --- world 2: Sunburnt Dunes -----------------------------------------------------
  { name: N_('Dune Pillars'), start: [2, 9, 'right'],
    build: (g) => { g.border(); for (let x = 4; x <= 28; x += 4) for (let y = 3; y <= 15; y += 4) g.set(x, y); } },
  { name: N_('Oasis'), start: [3, 3, 'right'],
    build: (g) => g.border().box(9, 5, 14, 10).clear(15, 5, 2, 1).clear(15, 14, 2, 1).clear(9, 9, 1, 2).clear(22, 9, 1, 2).rect(14, 9, 4, 2) },
  { name: N_('Canyon Comb'), start: [2, 16, 'up'],
    build: (g) => g.border().vl(5, 1, 13).vl(10, 6, 13).vl(15, 1, 13).vl(20, 6, 13).vl(25, 1, 13) },
  { name: N_('Mirage Gates'), start: [4, 10, 'right'],
    portals: [[7, 4, 24, 15], [7, 15, 24, 4]],
    build: (g) => g.border().vl(15, 1, 18).vl(16, 1, 18) },
  { name: N_('Scarab Run'), start: [3, 10, 'right'],
    movers: [{ path: [[3, 3], [28, 3]], speed: 3 }, { path: [[28, 16], [3, 16]], speed: 3 }],
    build: (g) => g.border().hl(6, 6, 20).hl(6, 13, 20) },

  // --- world 3: Glimmering Glacier --------------------------------------------------
  { name: N_('Ice Spiral'), start: [6, 1, 'right'],
    build: (g) => g.border().hl(3, 3, 26).vl(28, 3, 14).hl(5, 16, 24).vl(5, 6, 11).hl(5, 6, 20).vl(24, 6, 8).hl(8, 13, 17).vl(8, 9, 5).hl(8, 9, 13) },
  { name: N_('Frozen Rooms'), start: [3, 7, 'right'],
    build: (g) => g.border().vl(15, 1, 18).clear(15, 4, 1, 2).clear(15, 14, 1, 2).hl(1, 10, 30).clear(7, 10, 2, 1).clear(23, 10, 2, 1)
      .rect(4, 4, 2, 2).rect(25, 4, 2, 2).rect(4, 14, 2, 2).rect(25, 14, 2, 2) },
  { name: N_('Crystal Field'), start: [3, 11, 'right'],
    build: (g) => { g.border(); [[6, 5], [13, 5], [18, 5], [25, 5], [6, 14], [13, 14], [18, 14], [25, 14], [10, 9], [21, 10]].forEach(([x, y]) => g.diamond(x, y)); } },
  { name: N_('Glacier Gates'), wrap: true, start: [4, 2, 'right'],
    portals: [[3, 9, 28, 10]],
    build: (g) => g.hl(0, 5, 32).clear(6, 5, 3, 1).hl(0, 14, 32).clear(23, 14, 3, 1).vl(16, 7, 6) },
  { name: N_('Avalanche'), start: [3, 4, 'down'],
    movers: [{ path: [[8, 1], [8, 18]], speed: 3 }, { path: [[16, 18], [16, 1]], speed: 3 }, { path: [[24, 1], [24, 18]], speed: 3 }],
    build: (g) => g.border().rect(11, 8, 2, 4).rect(19, 8, 2, 4) },

  // --- world 4: Azure Abyss -----------------------------------------------------------
  { name: N_('Coral Maze'), start: [1, 10, 'right'],
    build: (g) => g.border().hl(3, 3, 5).vl(3, 4, 3).hl(10, 5, 4).vl(7, 6, 3).hl(11, 8, 2).vl(13, 1, 2).set(1, 9).set(1, 8)
      .mirrorX().mirrorY().clear(1, 10).clear(1, 9) },
  { name: N_('Kelp Forest'), start: [1, 3, 'down'],
    build: (g) => { g.border(); [11, 9, 12, 8, 12, 9, 11, 10, 12].forEach((n, i) => { const x = 3 + i * 3; if (i % 2) g.vl(x, ROWS - 1 - n, n); else g.vl(x, 1, n); }); } },
  { name: N_('Sunken Ship'), start: [3, 17, 'right'],
    build: (g) => g.border().hl(6, 13, 20).set(5, 12).set(4, 11).set(26, 12).set(27, 11).vl(15, 4, 9).hl(11, 5, 4).hl(17, 7, 4).box(8, 10, 4, 3).clear(9, 10, 2, 1) },
  { name: N_('Whirlpools'), start: [3, 10, 'right'],
    portals: [[5, 4, 26, 15], [26, 3, 5, 16], [12, 15, 19, 4]],
    build: (g) => g.border().vl(10, 1, 7).vl(21, 12, 7).hl(1, 13, 8).hl(23, 6, 8) },
  { name: N_('Jellyfish Jam'), start: [5, 9, 'right'],
    movers: [
      { path: [[11, 5], [20, 5], [20, 14], [11, 14]], loop: true, speed: 3.2 },
      { path: [[3, 2], [3, 17]], speed: 2.4 }, { path: [[28, 17], [28, 2]], speed: 2.4 },
      { path: [[6, 2], [25, 2]], speed: 2.8 }, { path: [[25, 17], [6, 17]], speed: 2.8 },
    ],
    build: (g) => g.border().rect(14, 8, 4, 4) },

  // --- world 5: Molten Mountain -------------------------------------------------------
  { name: N_('Lava Rivers'), start: [3, 2, 'right'],
    build: (g) => g.border().hl(1, 4, 26).hl(5, 8, 26).hl(1, 12, 26).hl(5, 16, 26) },
  { name: N_('Magma Chambers'), start: [6, 18, 'right'],
    build: (g) => g.border().box(3, 2, 26, 16).clear(15, 2, 2, 1).box(7, 5, 18, 10).clear(15, 14, 2, 1).box(11, 8, 10, 4).clear(11, 9, 1, 2).clear(20, 9, 1, 2) },
  { name: N_('Fire Walk'), start: [3, 10, 'right'],
    build: (g) => { g.border(); for (let i = 0; i < 7; i++) { g.hl(2 + i * 4, 2 + i * 2, 3); g.hl(2 + i * 4, 17 - i * 2, 3); } } },
  { name: N_('Eruption'), start: [4, 10, 'right'],
    movers: [{ path: [[2, 2], [29, 2]], speed: 4.5 }, { path: [[29, 17], [2, 17]], speed: 4.5 },
      { path: [[10, 6], [10, 13]], speed: 3 }, { path: [[21, 13], [21, 6]], speed: 3 }],
    build: (g) => g.border().rect(5, 5, 2, 2).rect(25, 5, 2, 2).rect(5, 13, 2, 2).rect(25, 13, 2, 2).rect(14, 8, 4, 4) },
  { name: N_('Caldera'), wrap: true, start: [2, 9, 'right'],
    portals: [[3, 3, 28, 16]],
    movers: [{ path: [[10, 6], [21, 6], [21, 13], [10, 13]], loop: true, speed: 3.5 }],
    build: (g) => g.box(8, 4, 16, 12).clear(15, 4, 2, 1).clear(15, 15, 2, 1).clear(8, 9, 1, 2).clear(23, 9, 1, 2).rect(14, 9, 4, 2) },

  // --- world 6: Neon Nexus ------------------------------------------------------------------
  { name: N_('Circuit Board'), start: [3, 17, 'right'],
    build: (g) => g.border().rect(5, 5, 4, 3).rect(23, 12, 4, 3).rect(14, 2, 4, 2).rect(14, 16, 4, 2)
      .hl(9, 6, 5).vl(13, 6, 5).hl(13, 10, 6).vl(18, 10, 3).hl(18, 13, 5).vl(26, 3, 6).hl(20, 3, 6).vl(5, 11, 5).hl(5, 15, 5) },
  { name: N_('Pixel Critters'), start: [2, 10, 'right'],
    movers: [{ path: [[1, 9], [30, 9]], speed: 2.6 }],
    build: (g) => {
      g.border();
      const critter = ['#.....#', '.#...#.', '#######', '##.#.##', '#.....#'];
      g.shape(4, 2, critter).shape(13, 2, critter).shape(22, 2, critter).shape(4, 13, critter).shape(13, 13, critter).shape(22, 13, critter);
    } },
  { name: N_('Grid Lock'), start: [2, 10, 'right'],
    movers: [{ path: [[1, 4], [30, 4]], speed: 3.5 }, { path: [[30, 13], [1, 13]], speed: 3.5 }, { path: [[10, 1], [10, 18]], speed: 3 }, { path: [[22, 18], [22, 1]], speed: 3 }],
    build: (g) => { g.border(); for (let x = 3; x <= 28; x += 3) for (let y = 3; y <= 15; y += 3) g.set(x, y); } },
  { name: N_('Hyperloop'), wrap: true, start: [3, 2, 'right'],
    portals: [[5, 9, 26, 3], [26, 10, 5, 16]],
    build: (g) => g.hl(0, 6, 32).hl(0, 13, 32).vl(15, 7, 2).vl(16, 11, 2) },
  { name: N_('Final Byte'), start: [2, 2, 'right'],
    portals: [[2, 17, 29, 2]],
    movers: [{ path: [[1, 10], [4, 10]], speed: 2 }, { path: [[27, 9], [30, 9]], speed: 2 },
      { path: [[9, 6], [22, 6], [22, 13], [9, 13]], loop: true, speed: 4 }, { path: [[15, 1], [15, 3]], speed: 1.5 }],
    build: (g) => g.border().box(6, 4, 20, 12).clear(15, 4, 2, 1).clear(15, 15, 2, 1).clear(6, 9, 1, 2).clear(25, 9, 1, 2)
      .rect(12, 9, 8, 2).rect(15, 7, 2, 6) },
];

export const DIRS = {
  up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
};
export const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };

function expandPath(path, loop) {
  // Waypoints to the list of cells along the path.
  const cells = [];
  const pts = loop ? [...path, path[0]] : path;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
    let x = ax, y = ay;
    while (x !== bx || y !== by) { cells.push([x, y]); x += dx; y += dy; }
  }
  if (!loop) cells.push(pts[pts.length - 1]);
  return cells;
}

function buildLevel(def, index) {
  const g = new Grid();
  def.build(g);
  const world = Math.floor(index / 5);
  const portals = (def.portals || []).map(([ax, ay, bx, by], i) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, hue: [190, 300, 45][i % 3] }));
  for (const p of portals) { g.set(p.a.x, p.a.y, 0); g.set(p.b.x, p.b.y, 0); }
  const movers = (def.movers || []).map((m) => ({ cells: expandPath(m.path, !!m.loop), loop: !!m.loop, speed: m.speed || 3 }));
  const n = index + 1;
  return {
    n,
    name: def.name,
    world,
    worldId: WORLDS[world].id,
    worldName: WORLDS[world].name,
    walls: g.c,
    wrap: !!def.wrap,
    start: { x: def.start[0], y: def.start[1], dir: def.start[2] },
    portals,
    movers,
    target: 8 + Math.floor(n * 0.4),
    fruit: ['apple', 'cherry', 'orange', 'grape', 'strawberry', 'lemon'][index % 6],
  };
}

export const LEVELS = DEFS.map(buildLevel);

export function isWall(level, x, y) {
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return true;
  return level.walls[y * COLS + x] === 1;
}

export function portalAt(level, x, y) {
  for (const p of level.portals) {
    if (p.a.x === x && p.a.y === y) return { to: p.b, portal: p };
    if (p.b.x === x && p.b.y === y) return { to: p.a, portal: p };
  }
  return null;
}

// Cells of all mover paths (fruit never spawns there).
export function moverCells(level) {
  const s = new Set();
  for (const m of level.movers) for (const [x, y] of m.cells) s.add(y * COLS + x);
  return s;
}

// reachable returns the set of cells reachable from (x, y), following
// portals and wrapping when the level wraps.
export function reachable(level, x, y) {
  const seen = new Uint8Array(COLS * ROWS);
  const q = [[x, y]];
  seen[y * COLS + x] = 1;
  while (q.length) {
    const [cx, cy] = q.pop();
    for (const d of Object.values(DIRS)) {
      let nx = cx + d.x, ny = cy + d.y;
      if (level.wrap) { nx = (nx + COLS) % COLS; ny = (ny + ROWS) % ROWS; }
      if (isWall(level, nx, ny)) continue;
      const p = portalAt(level, nx, ny);
      for (const [px, py] of p ? [[nx, ny], [p.to.x, p.to.y]] : [[nx, ny]]) {
        const k = py * COLS + px;
        if (!seen[k]) { seen[k] = 1; q.push([px, py]); }
      }
    }
  }
  return seen;
}
