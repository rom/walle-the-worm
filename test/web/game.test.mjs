// Game logic tests: run with  node --test test/web/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, PHASE } from '../../web/js/game.js';
import { LEVELS } from '../../web/js/levels.js';
import { DIFFICULTIES } from '../../web/js/difficulty.js';

function run(g, seconds, ai = false) {
  for (let t = 0; t < seconds; t += 1 / 60) {
    if (ai) { const d = g.aiDirection(); if (d) g.steer(d); }
    g.update(1 / 60);
  }
}

test('intro turns into play', () => {
  const g = new Game({ seed: 1 });
  assert.equal(g.phase, PHASE.INTRO);
  run(g, 2.5);
  assert.equal(g.phase, PHASE.PLAY);
});

test('running into the border wall costs a life', () => {
  const g = new Game({ seed: 1 });
  run(g, 2.3);
  g.steer('up');
  run(g, 3);
  assert.ok(g.drainEvents().some((e) => e.type === 'die' && e.cause === 'wall'));
  assert.equal(g.lives, 2);
});

test('reversing is ignored', () => {
  const g = new Game({ seed: 1 });
  g.steer('left');
  assert.deepEqual(g.queue, []);
});

test('the AI clears levels on every difficulty without crashing', () => {
  for (const d of DIFFICULTIES) {
    const g = new Game({ difficultyId: d.id, seed: 7, demo: true });
    run(g, 120, true);
    assert.ok(g.score > 0, `${d.id}: no score`);
    assert.ok(g.totalFruits > 5, `${d.id}: only ${g.totalFruits} fruits`);
  }
});

test('every level can be played by the AI for a while', () => {
  for (const l of LEVELS) {
    const g = new Game({ startLevel: l.n, seed: l.n, demo: true, difficultyId: 'easy' });
    run(g, 40, true);
    assert.ok(g.totalFruits >= 3 || g.levelNo > l.n, `level ${l.n}: ${g.totalFruits} fruits, phase ${g.phase}`);
  }
});

test('eating grows the worm and scores', () => {
  const g = new Game({ seed: 3 });
  g.fruit = { x: g.head.x + 1, y: g.head.y, kind: 'apple' };
  const len = g.body.length;
  run(g, 2.3 + g.interval * 1.05);
  const ev = g.drainEvents();
  assert.ok(ev.some((e) => e.type === 'eat'), JSON.stringify(ev.map((e) => e.type)));
  assert.ok(g.score > 0);
  run(g, g.interval * 3);
  assert.equal(g.body.length, len + g.diff.growth);
});
