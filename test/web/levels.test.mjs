// Checks every level: the start lane is free, all free cells are reachable,
// portals and movers sit on free cells. Run: node --test test/web
import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, COLS, ROWS, DIRS, isWall, reachable, moverCells, portalAt } from '../../web/js/levels.js';

export function ascii(l) {
  const mc = moverCells(l);
  let out = '';
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      let ch = isWall(l, x, y) ? '#' : '.';
      if (mc.has(y * COLS + x)) ch = 'm';
      if (portalAt(l, x, y)) ch = 'O';
      if (l.start.x === x && l.start.y === y) ch = 'S';
      out += ch;
    }
    out += '\n';
  }
  return out;
}

test('there are at least 25 levels', () => assert.ok(LEVELS.length >= 25));

for (const l of LEVELS) {
  test(`level ${l.n} ${l.name}`, () => {
    const d = DIRS[l.start.dir];
    const mc = moverCells(l);
    for (let i = 0; i < 6; i++) {
      const x = l.start.x + d.x * i, y = l.start.y + d.y * i;
      assert.ok(!isWall(l, x, y), `start lane blocked at ${x},${y}\n${ascii(l)}`);
      assert.ok(!mc.has(y * COLS + x), `start lane crosses a mover at ${x},${y}\n${ascii(l)}`);
      assert.ok(!portalAt(l, x, y), `start lane hits a portal at ${x},${y}`);
    }
    const seen = reachable(l, l.start.x, l.start.y);
    let free = 0, reach = 0;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (!isWall(l, x, y)) { free++; if (seen[y * COLS + x]) reach++; }
    }
    assert.equal(reach, free, `unreachable free cells (${free - reach})\n${ascii(l)}`);
    for (const m of l.movers) for (const [x, y] of m.cells) assert.ok(!isWall(l, x, y), `mover on wall ${x},${y}\n${ascii(l)}`);
    // movers must be able to walk their path: consecutive cells adjacent
    for (const m of l.movers) for (let i = 1; i < m.cells.length; i++) {
      const [ax, ay] = m.cells[i - 1], [bx, by] = m.cells[i];
      assert.equal(Math.abs(ax - bx) + Math.abs(ay - by), 1);
    }
    assert.ok(free - mc.size > 150, 'too little space for fruit');
  });
}
