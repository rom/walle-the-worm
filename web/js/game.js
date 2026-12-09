// Game logic: the worm, fruit, beetles, scoring and the state machine of a
// round. It knows nothing about the DOM, canvas or audio; it emits events
// (game.events) that the renderer and the sound engine react to. That keeps
// it testable in Node (test/web/game.test.mjs).
import { COLS, ROWS, DIRS, OPPOSITE, LEVELS, isWall, portalAt, moverCells, reachable } from './levels.js';
import { difficulty, speedFor } from './difficulty.js';
import { rng } from './rng.js';

export const PHASE = {
  INTRO: 'intro', PLAY: 'play', DYING: 'dying', CLEAR: 'clear', OVER: 'over', VICTORY: 'victory',
};

const INTRO_TIME = 2.2;
const DYING_TIME = 1.5;
const CLEAR_TIME = 3.2;

export class Game {
  constructor({ difficultyId = 'normal', startLevel = 1, seed = Date.now(), demo = false } = {}) {
    this.diff = difficulty(difficultyId);
    this.rand = rng(seed);
    this.demo = demo;
    this.score = 0;
    this.lives = this.diff.lives;
    this.totalFruits = 0;
    this.startLevel = Math.max(1, Math.min(LEVELS.length, startLevel));
    this.time = 0; // total play time
    this.events = [];
    this.paused = false;
    this.loadLevel(this.startLevel);
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  loadLevel(n) {
    this.levelNo = n;
    this.level = LEVELS[n - 1];
    this.target = Math.max(4, Math.round(this.level.target * this.diff.targetMul));
    this.eaten = 0;
    this.levelTime = 0;
    this.deathsThisLevel = 0;
    this.blocked = moverCells(this.level);
    this.fruit = null;
    this.bonus = null;
    this.combo = 1;
    this.lastEat = -100;
    this.resetWorm();
    this.spawnFruit();
    this.phase = PHASE.INTRO;
    this.phaseTime = 0;
    this.emit('level', { level: this.level });
  }

  resetWorm() {
    const { x, y, dir } = this.level.start;
    const d = DIRS[dir];
    const len = this.diff.startLength;
    this.body = [];
    for (let i = 0; i < len; i++) this.body.push({ x: x - d.x * i, y: y - d.y * i });
    // Cells behind the start may be walls: pile the tail up on the start cell.
    this.body = this.body.map((c) => (isWall(this.level, c.x, c.y) ? { x, y } : c));
    this.prev = this.body.map((c) => ({ ...c }));
    this.dir = dir;
    this.queue = [];
    this.grow = 0;
    this.acc = 0;
    this.movers = this.level.movers.map((m, i) => ({ ...m, pos: (i * 7) % m.cells.length, dirSign: 1, prevCell: null, cell: m.cells[0] }));
    this.updateMoverCells();
    this.sinceTeleport = 99;
  }

  get speed() { return speedFor(this.diff, this.levelNo, this.eaten); }
  get interval() { return 1 / this.speed; }
  get head() { return this.body[0]; }
  // Fraction of the current step that has passed (for smooth rendering).
  get alpha() { return this.phase === PHASE.PLAY ? Math.min(1, this.acc / this.interval) : (this.phase === PHASE.DYING ? 0 : 1); }

  // steer queues a direction change. Up to three are buffered so that quick
  // turns (e.g. up then left within one step) are not lost.
  steer(dir) {
    if (!DIRS[dir] || this.paused) return;
    const last = this.queue.length ? this.queue[this.queue.length - 1] : this.dir;
    if (dir === last || dir === OPPOSITE[last]) return;
    if (this.queue.length < 3) this.queue.push(dir);
    if (this.phase === PHASE.INTRO && this.phaseTime > 0.4 && !this.demo) {
      // a turn during the countdown starts the level at once
      this.phaseTime = INTRO_TIME;
    }
  }

  update(dt) {
    if (this.paused || this.phase === PHASE.OVER || this.phase === PHASE.VICTORY) return;
    dt = Math.min(dt, 0.1);
    this.phaseTime += dt;
    switch (this.phase) {
      case PHASE.INTRO:
        if (this.phaseTime >= INTRO_TIME) { this.phase = PHASE.PLAY; this.phaseTime = 0; this.emit('go'); }
        break;
      case PHASE.PLAY:
        this.time += dt;
        this.levelTime += dt;
        this.updateBonus(dt);
        this.acc += dt;
        this.moveMovers(dt);
        while (this.acc >= this.interval && this.phase === PHASE.PLAY) {
          this.acc -= this.interval;
          this.step();
        }
        if (this.phase === PHASE.PLAY) this.checkMoverHits();
        break;
      case PHASE.DYING:
        if (this.phaseTime >= DYING_TIME) {
          if (this.lives <= 0) { this.phase = PHASE.OVER; this.emit('gameover', { score: this.score }); }
          else { this.resetWorm(); this.phase = PHASE.INTRO; this.phaseTime = 0.6; this.emit('respawn'); }
        }
        break;
      case PHASE.CLEAR:
        if (this.phaseTime >= CLEAR_TIME) {
          if (this.levelNo >= LEVELS.length) { this.phase = PHASE.VICTORY; this.emit('victory', { score: this.score }); }
          else this.loadLevel(this.levelNo + 1);
        }
        break;
    }
  }

  step() {
    this.prev = this.body.map((c) => ({ ...c }));
    for (const m of this.movers) m.stepCell = m.cell;
    if (this.queue.length) this.dir = this.queue.shift();
    const d = DIRS[this.dir];
    let nx = this.head.x + d.x, ny = this.head.y + d.y;
    if (this.level.wrap) {
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) this.emit('wrap');
      nx = (nx + COLS) % COLS; ny = (ny + ROWS) % ROWS;
    }
    if (isWall(this.level, nx, ny)) return this.die('wall', nx, ny);
    let teleported = null;
    const p = portalAt(this.level, nx, ny);
    if (p) { teleported = { from: { x: nx, y: ny }, to: { ...p.to }, hue: p.portal.hue }; nx = p.to.x; ny = p.to.y; }
    const willGrow = this.grow > 0;
    if (this.diff.selfCollide) {
      const n = this.body.length - (willGrow ? 0 : 1);
      for (let i = 0; i < n; i++) {
        if (this.body[i].x === nx && this.body[i].y === ny) return this.die('self', nx, ny);
      }
    }
    for (const m of this.movers) {
      if (m.cell[0] === nx && m.cell[1] === ny) return this.die('beetle', nx, ny);
    }
    this.body.unshift({ x: nx, y: ny });
    if (willGrow) { this.grow--; this.prev.push({ ...this.prev[this.prev.length - 1] }); } else this.body.pop();
    if (teleported) this.emit('portal', teleported);
    this.emit('step');

    if (this.fruit && nx === this.fruit.x && ny === this.fruit.y) this.eat();
    else if (this.bonus && nx === this.bonus.x && ny === this.bonus.y) this.eatBonus();
  }

  eat() {
    const f = this.fruit;
    const t = this.time;
    this.combo = t - this.lastEat <= this.diff.comboWindow ? Math.min(5, this.combo + 1) : 1;
    this.lastEat = t;
    const pts = Math.round((10 + 2 * this.levelNo) * this.combo * this.diff.scoreMul);
    this.score += pts;
    this.eaten++;
    this.totalFruits++;
    this.grow += this.diff.growth;
    this.fruit = null;
    this.emit('eat', { x: f.x, y: f.y, kind: f.kind, points: pts, combo: this.combo });
    if (this.eaten >= this.target) return this.clearLevel();
    this.spawnFruit();
    if (!this.bonus && this.eaten >= 2 && this.rand.chance(this.diff.bonusChance)) this.spawnBonus();
  }

  eatBonus() {
    const b = this.bonus;
    const frac = Math.max(0, b.left / b.life);
    const pts = Math.round((50 + 5 * this.levelNo) * this.diff.scoreMul * (0.5 + 0.5 * frac));
    this.score += pts;
    this.grow += 1;
    this.bonus = null;
    this.emit('bonus', { x: b.x, y: b.y, points: pts });
  }

  updateBonus(dt) {
    if (!this.bonus) return;
    this.bonus.left -= dt;
    if (this.bonus.left <= 0) { const b = this.bonus; this.bonus = null; this.emit('bonusExpire', { x: b.x, y: b.y }); }
  }

  clearLevel() {
    const par = this.target * 7;
    const timeBonus = Math.round(Math.max(0, par - this.levelTime) * 5 * this.diff.scoreMul);
    const perfect = this.deathsThisLevel === 0 ? Math.round(100 * this.diff.scoreMul) : 0;
    this.score += timeBonus + perfect;
    this.phase = PHASE.CLEAR;
    this.phaseTime = 0;
    this.bonus = null;
    this.emit('clear', { level: this.levelNo, timeBonus, perfect, time: this.levelTime, last: this.levelNo >= LEVELS.length });
  }

  die(cause, x, y) {
    this.lives--;
    this.deathsThisLevel++;
    this.phase = PHASE.DYING;
    this.phaseTime = 0;
    this.queue = [];
    this.combo = 1;
    this.prev = this.body.map((c) => ({ ...c }));
    this.emit('die', { cause, x, y, lives: this.lives });
  }

  // --- spawning -----------------------------------------------------------------

  freeCell(minDist) {
    const occupied = new Set(this.body.map((c) => c.y * COLS + c.x));
    const reach = reachable(this.level, this.head.x, this.head.y);
    const cand = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const k = y * COLS + x;
      if (!reach[k] || isWall(this.level, x, y) || occupied.has(k) || this.blocked.has(k) || portalAt(this.level, x, y)) continue;
      if (this.fruit && this.fruit.x === x && this.fruit.y === y) continue;
      if (this.bonus && this.bonus.x === x && this.bonus.y === y) continue;
      if (Math.abs(x - this.head.x) + Math.abs(y - this.head.y) < minDist) continue;
      cand.push({ x, y });
    }
    return cand.length ? this.rand.pick(cand) : null;
  }

  spawnFruit() {
    const c = this.freeCell(4) || this.freeCell(1);
    if (!c) { this.clearLevel(); return; }
    this.fruit = { ...c, kind: this.level.fruit, born: this.time };
    this.emit('spawn', { x: c.x, y: c.y });
  }

  spawnBonus() {
    const c = this.freeCell(5);
    if (!c) return;
    const life = this.diff.bonusTime;
    this.bonus = { ...c, life, left: life, born: this.time };
    this.emit('bonusSpawn', { x: c.x, y: c.y });
  }

  // --- beetles --------------------------------------------------------------------

  moveMovers(dt) {
    for (const m of this.movers) {
      const n = m.cells.length;
      if (n < 2) continue;
      m.pos += dt * m.speed * this.diff.moverSpeed * m.dirSign;
      if (m.loop) m.pos = ((m.pos % n) + n) % n;
      else if (m.pos >= n - 1) { m.pos = 2 * (n - 1) - m.pos; m.dirSign = -1; }
      else if (m.pos <= 0) { m.pos = -m.pos; m.dirSign = 1; }
    }
    this.updateMoverCells();
  }

  updateMoverCells() {
    for (const m of this.movers) {
      const n = m.cells.length;
      const i = Math.round(m.pos) % n;
      m.cell = m.cells[i];
    }
  }

  // moverXY returns the smooth position of a beetle for rendering.
  moverXY(m) {
    const n = m.cells.length;
    const i = Math.floor(m.pos) % n;
    const j = m.loop ? (i + 1) % n : Math.min(n - 1, i + 1);
    const f = m.pos - Math.floor(m.pos);
    const a = m.cells[i], b = m.cells[j];
    return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, dx: (b[0] - a[0]) * m.dirSign, dy: (b[1] - a[1]) * m.dirSign };
  }

  checkMoverHits() {
    for (const m of this.movers) {
      const [mx, my] = m.cell;
      if (this.head.x === mx && this.head.y === my) return this.die('beetle', mx, my);
      for (let i = 1; i < this.body.length; i++) {
        if (this.body[i].x === mx && this.body[i].y === my) {
          if (i < 2) return this.die('beetle', mx, my);
          const lost = this.body.length - i;
          this.body.length = i;
          this.prev.length = Math.min(this.prev.length, i);
          const pts = Math.round(lost * 2 * this.diff.scoreMul);
          this.score = Math.max(0, this.score - pts);
          this.emit('cut', { x: mx, y: my, lost, points: pts });
          break;
        }
      }
    }
  }

  // --- helpers for AI (attract mode) -----------------------------------------------

  // aiDirection returns a direction towards the fruit along a shortest path
  // that avoids walls, the body and beetle paths; or any safe direction.
  aiDirection() {
    const goal = this.bonus || this.fruit;
    const occupied = new Set(this.body.slice(0, -1).map((c) => c.y * COLS + c.x));
    const startDir = this.queue.length ? this.queue[this.queue.length - 1] : this.dir;
    const safe = (x, y) => !isWall(this.level, x, y) && !occupied.has(y * COLS + x) && !this.movers.some((m) => Math.abs(m.cell[0] - x) + Math.abs(m.cell[1] - y) < 2);
    const wrap = (x, y) => (this.level.wrap ? [(x + COLS) % COLS, (y + ROWS) % ROWS] : [x, y]);
    const prevStep = new Map();
    const q = [];
    for (const [dn, d] of Object.entries(DIRS)) {
      if (dn === OPPOSITE[startDir]) continue;
      let [x, y] = wrap(this.head.x + d.x, this.head.y + d.y);
      if (!safe(x, y)) continue;
      const p = portalAt(this.level, x, y);
      if (p) [x, y] = [p.to.x, p.to.y];
      const k = y * COLS + x;
      if (!prevStep.has(k)) { prevStep.set(k, dn); q.push([x, y]); }
    }
    let fallback = q.length ? prevStep.get(q[0][1] * COLS + q[0][0]) : startDir;
    for (let qi = 0; qi < q.length; qi++) {
      const [x, y] = q[qi];
      if (goal && x === goal.x && y === goal.y) return prevStep.get(y * COLS + x);
      for (const d of Object.values(DIRS)) {
        let [nx, ny] = wrap(x + d.x, y + d.y);
        if (!safe(nx, ny)) continue;
        const p = portalAt(this.level, nx, ny);
        if (p) [nx, ny] = [p.to.x, p.to.y];
        const k = ny * COLS + nx;
        if (!prevStep.has(k)) { prevStep.set(k, prevStep.get(y * COLS + x)); q.push([nx, ny]); }
      }
    }
    return fallback;
  }
}
