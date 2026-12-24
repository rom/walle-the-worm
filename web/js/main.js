// Walle the Worm: application controller. Owns the screens (menu, level
// select, top 10, settings, help), the game loop, the HUD and the
// connection between game events, effects and sound.
import { Game, PHASE } from './game.js';
import { LEVELS, WORLDS, COLS, ROWS } from './levels.js';
import { DIFFICULTIES, difficulty } from './difficulty.js';
import { Renderer, drawThumb, drawLogoWorm } from './render.js';
import { THEMES, THEME_ORDER, SKINS, PATTERNS, themeFor } from './themes.js';
import * as S from './settings.js';
import { Input } from './input.js';
import { audio } from './audio.js';
import { music } from './music.js';
import { api } from './api.js';
import { sprite } from './sprites.js';
import { N_, t as tr, pickLang, setLang, liveText, locale, onLang } from './i18n.js';
import { mountFlags, showFlags } from './flags.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// text may be a function: then it follows a language change
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (typeof text === 'function') liveText(e, text);
  else if (text != null) e.textContent = text;
  return e;
};
const fmt = (n) => Math.round(n).toLocaleString(locale());
const NAME_HINT = N_('Use 1–16 letters, digits, spaces, . - or _');
const FRUIT_GOAL = { // one left, more left
  apple: [N_('Eat 1 apple'), N_('Eat {n} apples')],
  cherry: [N_('Eat 1 cherry'), N_('Eat {n} cherries')],
  orange: [N_('Eat 1 orange'), N_('Eat {n} oranges')],
  grape: [N_('Eat 1 grape'), N_('Eat {n} grapes')],
  strawberry: [N_('Eat 1 strawberry'), N_('Eat {n} strawberries')],
  lemon: [N_('Eat 1 lemon'), N_('Eat {n} lemons')],
};
const NAME_RE = /^[\p{L}\p{N} ._-]{1,16}$/u;

const server = {
  title: 'Walle the Worm', version: '', difficulties: DIFFICULTIES.map((d) => d.id), defaultDifficulty: 'normal',
  defaultTheme: 'auto', unlockAll: false, music: true, sounds: true, levels: LEVELS.length, perTable: 10, online: false,
};

const state = {
  mode: 'menu', // menu | game
  screen: 'menu',
  returnTo: null, // screen to go back to from settings
  game: null,
  demo: null,
  token: null,
  tokenPromise: null,
  scoreTab: 'normal',
  settingsTab: 'controls',
  lastSubmitted: null,
  shownScore: 0,
  countLabel: '',
  card: null,
  submitted: false,
};

const renderer = new Renderer($('#board'));
const input = new Input(onAction);

// --- boot ---------------------------------------------------------------------------

async function boot() {
  setLang(pickLang(S.load().lang)); // before the page is filled in
  try {
    const c = await api.config();
    Object.assign(server, c, { online: true });
  } catch { server.online = false; }
  document.title = server.title;
  S.load(server);
  state.scoreTab = S.get().difficulty;
  mountFlags((lang) => S.set({ lang }));
  buildLogo();
  buildDifficultyPicker();
  bindStatic();
  applySettings();
  S.onChange(applySettings);
  onLang(refreshTexts);
  input.attachSwipe($('#stage'));
  input.attachPad($('#touchpad'));
  window.addEventListener('resize', layout);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', layout);
  document.addEventListener('visibilitychange', () => { if (document.hidden && state.mode === 'game') pause(true); });
  // audio may only start after a user gesture
  const unlock = () => { audio.unlock(); applySettings(); music.resume(); };
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  startDemo();
  showScreen('menu');
  layout();
  $('#app').classList.remove('booting');
  $('#menu-version').textContent = server.version && server.version !== 'dev' ? 'v' + server.version : '';
  if (!server.online) toast(tr('Playing offline: the top 10 is not available.'));
  music.playMenu();
  requestAnimationFrame(loop);
}

// refreshTexts writes the generated text of the open screen again. Cards and
// the banner follow by themselves (liveText).
function refreshTexts() {
  const root = state.screen && !state.card ? $('#' + state.screen) : null;
  const items = () => $$('button:not([disabled]), input, select', root);
  const at = root ? items().indexOf(document.activeElement) : -1;
  input.capture = null;
  buildDifficultyPicker();
  updateMenuInfo();
  if (state.screen === 'levels') buildLevels();
  if (state.screen === 'scores') loadScores();
  if (state.screen === 'settings') buildSettings();
  if (state.screen === 'help') buildHelp();
  if (state.game) updateHud(0, true);
  if (at >= 0) items()[at]?.focus({ preventScroll: true });
}

// The language flags show on every screen but not while the worm moves.
function updateFlags() {
  const on = state.mode !== 'game' || state.screen !== null || state.card === 'pause' || state.card === 'over';
  showFlags(on);
  document.body.classList.toggle('flags-on', on);
}

function applySettings() {
  const s = S.get();
  audio.configure(s);
  renderer.setOptions({ grid: s.grid, reducedMotion: s.reducedMotion, particles: s.particles, shake: s.shake, eyes: s.eyes });
  document.body.classList.toggle('crt', s.crt);
  document.body.classList.toggle('reduced', s.reducedMotion);
  $('#fps').classList.toggle('hidden', !s.showFps);
  $('#btn-music').classList.toggle('off', !s.music);
  applyTheme();
  updateTouchpad();
  updateMenuInfo();
}

function currentSkin() {
  const s = S.get();
  return s.skin === 'custom' ? { ...s.custom } : { ...(SKINS[s.skin] || SKINS.walle) };
}

function applyTheme() {
  const g = state.mode === 'game' ? state.game : state.demo;
  const worldId = g ? g.level.worldId : 'meadow';
  const t = themeFor(S.get().theme, worldId);
  renderer.setTheme(t, currentSkin());
  const root = document.documentElement.style;
  root.setProperty('--page1', t.page[0]);
  root.setProperty('--page2', t.page[1]);
  root.setProperty('--page3', t.page[2]);
  root.setProperty('--accent', t.accent);
  root.setProperty('--frame', t.frame);
  root.setProperty('--hud', t.hud);
  const meta = $('meta[name=theme-color]');
  if (meta) meta.content = t.page[0];
}

function layout() {
  const stage = $('#stage');
  const r = stage.getBoundingClientRect();
  const pad = window.innerWidth < 720 ? 16 : 32;
  renderer.fit(Math.max(100, r.width - pad), Math.max(100, r.height - pad));
}

function updateTouchpad() {
  const mode = S.get().touch;
  const touch = matchMedia('(pointer: coarse)').matches;
  const show = state.mode === 'game' && (mode === 'dpad' || (mode === 'auto' && touch));
  $('#touchpad').classList.toggle('hidden', !show);
}

// --- main loop ------------------------------------------------------------------------

let last = performance.now();
let fpsAcc = 0, fpsN = 0;
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) { $('#fps').textContent = Math.round(fpsN / fpsAcc) + ' fps'; fpsAcc = 0; fpsN = 0; }

  if (state.mode === 'game' && state.game) {
    const g = state.game;
    g.update(dt);
    countdown(g);
    for (const e of g.drainEvents()) onGameEvent(e);
    renderer.frame(g, g.paused ? 0 : dt);
    updateHud(dt);
  } else if (state.demo) {
    const d = state.demo;
    if (d.phase === PHASE.PLAY) { const dir = d.aiDirection(); if (dir) d.steer(dir); }
    d.update(dt);
    for (const e of d.drainEvents()) onDemoEvent(e);
    if (d.phase === PHASE.OVER || d.phase === PHASE.VICTORY || d.levelTime > 75) startDemo();
    renderer.frame(d, dt, true);
  }
  if (state.screen === 'menu') drawLogoWorm($('#logo-worm'), currentSkin(), now / 1000);
  requestAnimationFrame(loop);
}

// --- attract mode -----------------------------------------------------------------------

function startDemo() {
  const n = 1 + Math.floor(Math.random() * LEVELS.length);
  state.demo = new Game({ difficultyId: 'normal', startLevel: n, seed: Date.now(), demo: true });
  state.demo.drainEvents();
  renderer.setLevel(state.demo.level);
  renderer.fx.clear();
  if (state.mode !== 'game') applyTheme();
}

function onDemoEvent(e) {
  const fx = renderer.fx;
  if (e.type === 'eat') { fx.burst(e.x + 0.5, e.y + 0.5, fruitColors(state.demo.level.fruit), 12, 4); fx.ring(e.x + 0.5, e.y + 0.5, '#fff'); }
  if (e.type === 'level') { renderer.setLevel(e.level); applyTheme(); }
  if (e.type === 'die') { fx.burst(state.demo.head.x + 0.5, state.demo.head.y + 0.5, ['#fff', '#aaa'], 14, 4); }
}

// --- game -------------------------------------------------------------------------------

function startGame(level = 1) {
  const s = S.get();
  audio.unlock();
  state.mode = 'game';
  state.game = new Game({ difficultyId: s.difficulty, startLevel: level, seed: Date.now() });
  state.shownScore = 0;
  state.submitted = false;
  state.token = null;
  state.tokenPromise = server.online ? api.round(s.difficulty, level).then((r) => (state.token = r.token)).catch(() => null) : Promise.resolve(null);
  renderer.fx.clear();
  hideCard();
  showScreen(null);
  document.body.classList.remove('menu-mode');
  $('#hud').classList.remove('hidden');
  updateTouchpad();
  buildLives();
  layout();
  audio.play('select');
}

function quitToMenu() {
  state.mode = 'menu';
  state.game = null;
  hideCard();
  hideBanner();
  $('#hud').classList.add('hidden');
  document.body.classList.add('menu-mode');
  updateTouchpad();
  startDemo();
  showScreen('menu');
  music.duck(false);
  music.playMenu();
  layout();
}

function countdown(g) {
  if (g.phase !== PHASE.INTRO || g.paused) { state.countLabel = ''; return; }
  const left = 2.2 - g.phaseTime;
  const label = left > 1.4 ? 'ready' : left > 0.7 ? 'set' : 'go';
  if (label !== state.countLabel) {
    state.countLabel = label;
    if (label !== 'go') audio.play('count');
  }
  if (g.phaseTime > 1.7) hideBanner();
}

function fruitColors(kind) {
  return ({
    apple: ['#ff5252', '#ff8a80', '#8bc34a'], cherry: ['#d81b60', '#ff6f91'], orange: ['#fb8c00', '#ffd180'],
    grape: ['#8e24aa', '#d1a3ff'], strawberry: ['#f4334b', '#ffe082', '#43a047'], lemon: ['#fdd835', '#fff9c4'],
  })[kind] || ['#fff'];
}

function onGameEvent(e) {
  const g = state.game, fx = renderer.fx;
  const cx = (e.x ?? 0) + 0.5, cy = (e.y ?? 0) + 0.5;
  switch (e.type) {
    case 'level':
      renderer.setLevel(e.level);
      applyTheme();
      music.duck(false);
      music.playLevel(e.level.n);
      S.unlock(g.diff.id, e.level.n);
      showBanner(g);
      updateHud(0, true);
      break;
    case 'go':
      audio.play('go');
      hideBanner();
      break;
    case 'step':
      if (S.get().turnClicks && g.dir !== state.lastDir) audio.play('turn');
      state.lastDir = g.dir;
      break;
    case 'eat':
      fx.burst(cx, cy, fruitColors(e.kind), 22, 6);
      fx.ring(cx, cy, '#ffffff', 1.4);
      fx.text(cx, cy - 0.3, '+' + e.points, '#ffffff', 0.75);
      if (e.combo > 1) fx.text(cx, cy - 1.2, tr('COMBO x{n}', { n: e.combo }), renderer.theme.accent, 0.6, { life: 1.3 });
      audio.play('eat', { combo: e.combo });
      bump('#hud-score');
      break;
    case 'bonus':
      fx.sparkle(cx, cy, '#ffe57f', 24);
      fx.ring(cx, cy, '#ffd740', 2.2);
      fx.text(cx, cy - 0.3, '+' + e.points, '#ffd740', 0.95, { life: 1.4 });
      audio.play('bonus');
      bump('#hud-score');
      break;
    case 'bonusSpawn':
      fx.ring(cx, cy, '#ffd740', 1.2);
      fx.sparkle(cx, cy, '#ffe57f', 8);
      audio.play('bonusSpawn');
      break;
    case 'bonusExpire':
      fx.burst(cx, cy, ['#ffffff', '#ffe57f'], 8, 2, { gravity: -2 });
      audio.play('bonusExpire');
      break;
    case 'portal':
      fx.ring(e.from.x + 0.5, e.from.y + 0.5, `hsl(${e.hue},100%,70%)`, 1.6);
      fx.ring(e.to.x + 0.5, e.to.y + 0.5, `hsl(${e.hue},100%,70%)`, 1.6);
      fx.burst(e.to.x + 0.5, e.to.y + 0.5, [`hsl(${e.hue},100%,70%)`, '#fff'], 12, 4, { gravity: 0 });
      audio.play('portal');
      break;
    case 'wrap':
      audio.play('wrap');
      break;
    case 'cut':
      fx.burst(cx, cy, [renderer.skin.a, renderer.skin.b, '#ffffff'], 18, 5);
      fx.text(cx, cy - 0.4, e.points ? '-' + e.points : tr('OUCH'), '#ff8a80', 0.6);
      fx.shake(0.15, 0.2);
      audio.play('cut');
      break;
    case 'die': {
      const h = g.head;
      fx.burst(h.x + 0.5, h.y + 0.5, [renderer.skin.a, renderer.skin.b, '#ffffff', '#ff5252'], 40, 8);
      fx.shake(0.45, 0.5);
      fx.flash('#ff2d55', 0.35, 0.45);
      audio.play('die');
      music.duck(true);
      buildLives();
      hideBanner();
      break;
    }
    case 'respawn':
      music.duck(false);
      showBanner(g, true);
      break;
    case 'clear':
      fx.confetti(COLS, ROWS, 140);
      for (let i = 0; i < 6; i++) setTimeout(() => fx.sparkle(2 + Math.random() * (COLS - 4), 2 + Math.random() * (ROWS - 4), '#fff59d', 16), i * 220);
      audio.play('clear');
      music.duck(true);
      if (!e.last) S.unlock(g.diff.id, e.level + 1);
      showClearCard(e);
      break;
    case 'gameover':
      music.stop(1.2);
      audio.play('gameover');
      setTimeout(() => endRound(false), 400);
      break;
    case 'victory':
      music.stop(1);
      audio.play('victory');
      fx.confetti(COLS, ROWS, 260);
      endRound(true);
      break;
  }
}

function pause(on) {
  const g = state.game;
  if (!g || state.mode !== 'game') return;
  if ([PHASE.OVER, PHASE.VICTORY].includes(g.phase)) return;
  if (on === undefined) on = !g.paused;
  if (on === g.paused) return;
  g.paused = on;
  music.duck(on);
  audio.play('pause');
  if (on) showPauseCard(); else { hideCard(); if (state.screen !== null) showScreen(null); }
}

// --- HUD ---------------------------------------------------------------------------------

function buildLives() {
  const g = state.game;
  const box = $('#hud-lives');
  box.textContent = '';
  for (let i = 0; i < g.diff.lives; i++) {
    const h = el('span', 'heart' + (i >= g.lives ? ' lost' : ''), '♥');
    box.append(h);
  }
}

const levelLine = (g) => `${tr('Level {n}', { n: g.levelNo })} · ${tr(g.level.name)}`;

function updateHud(dt, force) {
  const g = state.game;
  if (!g) return;
  if (state.shownScore !== g.score) {
    const diff = g.score - state.shownScore;
    state.shownScore += Math.sign(diff) * Math.max(1, Math.abs(diff) * Math.min(1, dt * 10));
    if (Math.abs(g.score - state.shownScore) < 1) state.shownScore = g.score;
    $('#hud-score').textContent = fmt(state.shownScore);
  }
  if (force || state.hudLevel !== g.levelNo) {
    state.hudLevel = g.levelNo;
    $('#hud-level').textContent = levelLine(g);
  }
  const eaten = Math.min(g.eaten, g.target);
  if (force || state.hudEaten !== eaten) {
    state.hudEaten = eaten;
    $('#hud-progress-bar').style.width = (100 * eaten / g.target) + '%';
    $('#hud-progress-text').textContent = `${eaten} / ${g.target}`;
  }
  const comboOn = g.combo > 1 && g.time - g.lastEat < g.diff.comboWindow && g.phase === PHASE.PLAY;
  const cb = $('#hud-combo');
  if (comboOn !== !cb.classList.contains('hidden') || (comboOn && cb.textContent !== 'x' + g.combo)) {
    cb.classList.toggle('hidden', !comboOn);
    cb.textContent = 'x' + g.combo;
  }
}

function bump(sel) {
  const e = $(sel);
  e.classList.remove('bump');
  void e.offsetWidth;
  e.classList.add('bump');
}

const worldLine = (w) => `${tr('World {n}', { n: w + 1 })} · ${tr(WORLDS[w].name)}`;

function showBanner(g, again = false) {
  const b = $('#banner');
  const { lives, levelNo, level: { name } } = g;
  const left = g.target - Math.min(g.eaten, g.target);
  const goal = FRUIT_GOAL[g.level.fruit][left === 1 ? 0 : 1];
  b.textContent = '';
  b.append(el('div', 'world', () => worldLine(g.level.world)));
  b.append(el('div', 'title', !again ? () => `${levelNo}. ${tr(name)}` : () => (lives === 1 ? tr('1 life left') : tr('{n} lives left', { n: lives }))));
  b.append(el('div', 'goal', () => tr(goal, { n: left })));
  const f = [];
  if (g.level.wrap) f.push(N_('↔ edges wrap around'));
  if (g.level.portals.length) f.push(N_('◎ portals'));
  if (g.level.movers.length) f.push(N_('🐞 beetles'));
  if (f.length && !again) b.append(el('div', 'features', () => f.map((s) => tr(s)).join('  ·  ')));
  b.classList.remove('hidden', 'out');
}

function hideBanner() {
  const b = $('#banner');
  if (b.classList.contains('hidden') || b.classList.contains('out')) return;
  b.classList.add('out');
  setTimeout(() => { if (b.classList.contains('out')) b.classList.add('hidden'); }, 400);
}

// --- cards (pause, level clear, game over) -----------------------------------------------------

function card(build, kind) {
  const c = $('#card');
  c.textContent = '';
  build(c);
  c.classList.remove('hidden');
  c.style.animation = 'none';
  void c.offsetWidth;
  c.style.animation = '';
  state.card = kind;
  updateFlags();
  const first = c.querySelector('input, .btn.primary, .btn');
  if (first) setTimeout(() => first.focus({ preventScroll: true }), 50);
}

function hideCard() { $('#card').classList.add('hidden'); state.card = null; updateFlags(); }

function button(text, cls, fn) {
  const b = el('button', 'btn ' + (cls || ''), text);
  b.type = 'button';
  b.addEventListener('click', () => { audio.play('select'); fn(); });
  return b;
}

function showPauseCard() {
  card((c) => {
    c.append(el('h2', null, () => tr('Paused')));
    const g = state.game;
    c.append(el('p', 'lead', () => `${levelLine(g)} · ${tr(g.diff.name)}`));
    const a = el('div', 'actions');
    a.append(button(() => tr('▶ Resume'), 'primary', () => pause(false)));
    a.append(button(() => tr('↻ Restart'), '', () => startGame(g.startLevel)));
    a.append(button(() => tr('⚙ Settings'), '', () => { hideCard(); state.returnTo = 'pause'; showScreen('settings'); }));
    a.append(button(() => tr('⌂ Menu'), '', () => quitToMenu()));
    c.append(a);
  }, 'pause');
}

function stats(rows) {
  const dl = el('dl', 'stats');
  rows.forEach(([k, v], i) => {
    const dt = el('dt', 'tally', k), dd = el('dd', 'tally', v);
    dt.style.setProperty('--i', i); dd.style.setProperty('--i', i);
    dl.append(dt, dd);
  });
  return dl;
}

function showClearCard(e) {
  const g = state.game;
  card((c) => {
    c.append(el('h2', null, () => (e.last ? tr('Final level clear!') : tr('Level clear!'))));
    c.append(el('p', 'lead', `${g.levelNo}. ${tr(g.level.name)}`));
    const rows = [[tr('Time'), e.time.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' s'], [tr('Speed bonus'), '+' + fmt(e.timeBonus)]];
    if (e.perfect) rows.push([tr('No lives lost'), '+' + fmt(e.perfect)]);
    rows.push([tr('Score'), fmt(g.score)]);
    c.append(stats(rows));
    if (!e.last) c.append(el('p', 'lead', tr('Next: {level}', { level: tr(LEVELS[g.levelNo].name) })));
  }, 'clear');
  setTimeout(() => { if (state.card === 'clear') hideCard(); }, 2900);
}

async function endRound(victory) {
  const g = state.game;
  if (!g || state.submitted) return;
  state.submitted = true;
  const s = S.get();
  const newBest = S.recordBest(g.diff.id, g.score);
  await state.tokenPromise;
  let table = null;
  if (server.online && state.token) {
    try { table = (await api.scores(g.diff.id)).scores; } catch { /* offline */ }
  }
  const qualifies = table && g.score > 0 && (table.length < server.perTable || g.score > table[table.length - 1].score);
  const sub = { score: g.score, level: g.levelNo, difficulty: g.diff.id, length: g.body.length, fruits: g.totalFruits, completed: victory, token: state.token };
  card((c) => {
    c.append(el('h2', null, () => (victory ? tr('You beat all 30 levels!') : tr('Game over'))));
    c.append(el('p', 'lead', () => `${g.diff.icon} ${tr(g.diff.name)} · ${tr('reached level {n}', { n: g.levelNo })}`));
    c.append(el('div', 'big-score', () => fmt(g.score)));
    if (newBest && g.score > 0) c.append(el('div', 'newbest', () => tr('PERSONAL BEST')));
    c.append(stats([[() => tr('Fruit eaten'), fmt(g.totalFruits)], [() => tr('Longest worm'), fmt(g.body.length)], [() => tr('Time'), Math.round(g.time) + ' s']]));
    const area = el('div', 'submit-area');
    c.append(area);
    const actions = el('div', 'actions');
    actions.append(button(() => tr('↻ Play again'), 'primary', () => startGame(g.startLevel)));
    actions.append(button(() => tr('Top 10'), '', () => { hideCard(); state.mode = 'menu'; state.game = null; $('#hud').classList.add('hidden'); document.body.classList.add('menu-mode'); startDemo(); music.playMenu(); state.scoreTab = sub.difficulty; showScreen('scores'); }));
    actions.append(button(() => tr('⌂ Menu'), '', quitToMenu));
    if (qualifies) {
      area.append(el('p', 'lead', () => tr('🏆 You made the top 10! Enter your name:')));
      const row = el('form', 'name-entry');
      const inp = el('input');
      inp.type = 'text'; inp.maxLength = 16; inp.value = s.name; inp.placeholder = tr('Your name'); inp.autocomplete = 'nickname'; inp.spellcheck = false;
      const ok = el('button', 'btn primary', () => tr('Save'));
      ok.type = 'submit';
      row.append(inp, ok);
      row.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = inp.value.trim().replace(/\s+/g, ' ');
        if (!NAME_RE.test(name)) { toast(tr(NAME_HINT)); inp.focus(); return; }
        ok.disabled = true;
        S.set({ name });
        await submitScore({ ...sub, name }, area);
      });
      area.append(row);
      audio.play('highscore');
      c.append(actions);
      setTimeout(() => inp.focus(), 80);
    } else {
      c.append(actions);
      // Not a top-10 score: still report the round (the arcade launcher
      // notices the end of a round by this request).
      if (server.online && state.token) submitScore({ ...sub, name: s.name || 'Walle' }, null);
      else if (!server.online) area.append(el('p', 'lead', () => tr('Offline: scores are not saved.')));
    }
  }, 'over');
}

async function submitScore(sub, area) {
  try {
    const r = await api.submit(sub);
    if (!area) return;
    area.textContent = '';
    if (r.rank) {
      state.lastSubmitted = { name: sub.name, score: sub.score, difficulty: sub.difficulty };
      area.append(el('p', 'lead', () => tr('Saved! You are #{n} on {difficulty}.', { n: r.rank, difficulty: tr(difficulty(sub.difficulty).name) })));
      const wrap = el('div', 'mini-table table-wrap');
      wrap.append(scoreTable(r.scores, sub.difficulty));
      area.append(wrap);
      renderer.fx.confetti(COLS, ROWS, 80);
    } else area.append(el('p', 'lead', () => tr('Saved.')));
  } catch (err) {
    if (area) { area.textContent = ''; area.append(el('p', 'lead', () => tr('Could not save the score: {error}', { error: tr(err.message) }))); }
  }
}

// --- screens ---------------------------------------------------------------------------------------

function showScreen(id) {
  state.screen = id;
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  if (id === 'levels') buildLevels();
  if (id === 'scores') loadScores();
  if (id === 'settings') buildSettings();
  if (id === 'help') buildHelp();
  if (id === 'menu') updateMenuInfo();
  updateFlags();
  if (state.mode !== 'game') document.body.classList.add('menu-mode');
  if (id) {
    const s = $('#' + id);
    const first = ['.btn.primary', '.tab.on', '.btn', 'button'].map((q) => s.querySelector(q)).find(Boolean);
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 30);
  }
}

function back() {
  if (input.capture) return;
  if (state.screen === 'settings' && state.returnTo === 'pause') {
    state.returnTo = null;
    showScreen(null);
    showPauseCard();
    return;
  }
  if (state.screen && state.screen !== 'menu') { audio.play('back'); showScreen('menu'); }
}

function bindStatic() {
  $$('[data-action]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.action;
    audio.unlock();
    if (a === 'play') startGame(1);
    else if (a === 'back') back();
    else { audio.play('select'); showScreen(a); }
  }));
  $$('#settings-tabs .tab').forEach((t) => t.addEventListener('click', () => { state.settingsTab = t.dataset.tab; audio.play('move'); buildSettings(); }));
  $('#btn-pause').addEventListener('click', () => pause());
  $('#btn-music').addEventListener('click', () => { S.set({ music: !S.get().music }); });
  $('#board').addEventListener('click', () => { if (state.mode === 'game' && state.game?.paused) pause(false); });
}

function buildLogo() {
  const h = $('#logo-title');
  h.textContent = '';
  const words = server.title.split(' ');
  let i = 0;
  const addWord = (w) => {
    const span = el('span', 'word');
    for (const ch of w) { const c = el('span', 'ch', ch); c.style.setProperty('--i', i++); span.append(c); }
    h.append(span);
  };
  if (words.length === 3 && words[1].toLowerCase() === 'the') { addWord(words[0]); h.append(el('small', null, 'the')); addWord(words[2]); }
  else words.forEach((w, k) => { if (k) h.append(' '); addWord(w); });
}

function buildDifficultyPicker() {
  const p = $('#diff-picker');
  p.textContent = '';
  for (const d of DIFFICULTIES) {
    const b = el('button', 'chip', `${d.icon} ${tr(d.name)}`);
    b.type = 'button';
    b.dataset.diff = d.id;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { S.set({ difficulty: d.id }); audio.play('move'); });
    p.append(b);
  }
}

function updateMenuInfo() {
  const s = S.get();
  const d = difficulty(s.difficulty);
  $$('#diff-picker .chip').forEach((c) => { const on = c.dataset.diff === s.difficulty; c.classList.toggle('on', on); c.setAttribute('aria-checked', on); });
  $('#diff-blurb').textContent = `${tr(d.blurb)} ${tr('Score ×{n}.', { n: d.scoreMul.toLocaleString(locale()) })}`;
  const best = S.localBest(s.difficulty);
  $('#menu-best').textContent = best
    ? tr('Your best on {difficulty}: {score}', { difficulty: tr(d.name), score: fmt(best) })
    : tr('Unlocked: level {n} of {total}', { n: server.unlockAll ? LEVELS.length : S.unlocked(s.difficulty), total: LEVELS.length });
}

function buildLevels() {
  const s = S.get();
  const max = server.unlockAll ? LEVELS.length : S.unlocked(s.difficulty);
  $('#levels-sub').textContent = tr('{difficulty}: {n} of {total} levels unlocked. Clear a level to unlock the next one.', { difficulty: tr(difficulty(s.difficulty).name), n: max, total: LEVELS.length });
  const grid = $('#level-grid');
  grid.textContent = '';
  for (const l of LEVELS) {
    if ((l.n - 1) % 5 === 0) grid.append(el('div', 'world-head', worldLine(l.world)));
    const locked = l.n > max;
    const tile = el('button', 'level-tile' + (locked ? ' locked' : ''));
    tile.type = 'button';
    const cv = el('canvas');
    cv.width = 192; cv.height = 120;
    drawThumb(cv, l, themeFor(s.theme === 'auto' ? 'auto' : s.theme, l.worldId));
    const meta = el('div', 'meta');
    meta.append(el('div', 'num', tr('Level {n}', { n: l.n })), el('div', 'name', tr(l.name)));
    const tags = el('div', 'tags');
    if (l.wrap) tags.append(el('span', null, '↔'));
    if (l.portals.length) tags.append(el('span', null, '◎'));
    if (l.movers.length) tags.append(el('span', null, '🐞'));
    tile.append(cv, meta, tags);
    tile.addEventListener('click', () => { if (locked) { audio.play('back'); toast(tr('Clear level {n} first.', { n: l.n - 1 })); } else startGame(l.n); });
    grid.append(tile);
  }
}

// --- top 10 ---------------------------------------------------------------------------------------

function scoreTable(list, diff) {
  const t = el('table', 'score-table');
  const head = el('tr');
  ['#', N_('Name'), N_('Level'), N_('Date'), N_('Score')].forEach((h, i) => { const th = el('th', i === 4 ? 'r' : '', () => tr(h)); head.append(th); });
  t.append(head);
  if (!list || !list.length) {
    const line = el('tr'); const td = el('td', 'empty', () => tr('No scores yet. Be the first!')); td.colSpan = 5; line.append(td); t.append(line);
    return t;
  }
  list.forEach((e, i) => {
    const line = el('tr', i < 3 ? 'medal-' + (i + 1) : '');
    const me = state.lastSubmitted && state.lastSubmitted.name === e.name && state.lastSubmitted.score === e.score && state.lastSubmitted.difficulty === diff;
    if (me) line.classList.add('me');
    const medal = ['🥇', '🥈', '🥉'][i] || String(i + 1);
    line.append(el('td', 'rank', medal), el('td', null, e.name), el('td', 'muted', (e.completed ? '🏁 ' : '') + e.level),
      el('td', 'muted', () => new Date(e.date).toLocaleDateString(locale())), el('td', 'score', () => fmt(e.score)));
    t.append(line);
  });
  return t;
}

let scoreRun = 0; // only the latest call may show its table
async function loadScores() {
  const run = ++scoreRun;
  const tabs = $('#score-tabs');
  tabs.textContent = '';
  for (const d of DIFFICULTIES) {
    const b = el('button', 'tab' + (d.id === state.scoreTab ? ' on' : ''), `${d.icon} ${tr(d.name)}`);
    b.type = 'button';
    b.addEventListener('click', () => { state.scoreTab = d.id; audio.play('move'); loadScores(); });
    tabs.append(b);
  }
  const show = (node) => { if (run === scoreRun) $('#score-table').replaceWith(Object.assign(node, { id: 'score-table' })); };
  const problem = (text) => { const t = scoreTable([], state.scoreTab); liveText(t.querySelector('.empty'), text); show(t); };
  if (!server.online) { problem(() => tr('The top 10 needs the server: you are offline.')); return; }
  try {
    const r = await api.scores(state.scoreTab);
    show(scoreTable(r.scores, state.scoreTab));
  } catch (err) {
    problem(() => tr('Could not load the scores: {error}', { error: tr(err.message) }));
  }
}

// --- settings ---------------------------------------------------------------------------------------

function group(title) { const g = el('div', 'group'); g.append(el('h3', null, title)); return g; }

function row(label, hint, control) {
  const r = el('div', 'row');
  const l = el('label');
  l.append(document.createTextNode(label));
  if (hint) l.append(el('span', 'hint', hint));
  r.append(l, control);
  return r;
}

function toggle(key, onChange) {
  const i = el('input', 'toggle');
  i.type = 'checkbox';
  i.checked = !!S.get()[key];
  i.addEventListener('change', () => { S.set({ [key]: i.checked }); audio.play('move'); onChange?.(i.checked); });
  return i;
}

function select(key, options, onChange) {
  const s = el('select');
  for (const [v, t] of options) { const o = el('option', null, t); o.value = v; s.append(o); }
  s.value = S.get()[key];
  s.addEventListener('change', () => { S.set({ [key]: s.value }); onChange?.(s.value); });
  return s;
}

function range(key) {
  const r = el('input');
  r.type = 'range'; r.min = 0; r.max = 1; r.step = 0.05; r.value = S.get()[key];
  r.addEventListener('input', () => S.set({ [key]: Number(r.value) }));
  r.addEventListener('change', () => audio.play(key === 'musicVolume' ? 'select' : 'eat', { combo: 2 }));
  return r;
}

function buildSettings() {
  $$('#settings-tabs .tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === state.settingsTab));
  const body = $('#settings-body');
  body.textContent = '';
  const s = S.get();
  if (state.settingsTab === 'controls') {
    const g = group(tr('Keyboard'));
    for (const a of S.ACTIONS) {
      const slots = el('div', 'keyslots');
      [0, 1].forEach((slot) => {
        const b = el('button', 'keyslot', S.keyLabel(s.keys[a.id][slot]));
        b.type = 'button';
        b.title = tr('Click, then press a key (Backspace clears)');
        b.addEventListener('click', () => {
          $$('.keyslot.listening').forEach((x) => x.classList.remove('listening'));
          b.classList.add('listening');
          b.textContent = tr('Press…');
          input.captureNext((code) => {
            if (code === 'Backspace' || code === 'Delete') S.bindKey(a.id, slot, '');
            else S.bindKey(a.id, slot, code);
            audio.play('select');
            buildSettings();
          });
        });
        slots.append(b);
      });
      g.append(row(tr(a.label), null, slots));
    }
    const reset = button(tr('Reset keys'), 'small', () => { S.set({ keys: structuredClone(S.DEFAULT_KEYS) }); buildSettings(); });
    g.append(row(tr('Default layout'), tr('Arrows and WASD to steer, P or Esc to pause'), reset));
    body.append(g);
    const t = group(tr('Touch and gamepad'));
    t.append(row(tr('Touch controls'), tr('Swipe anywhere, or use the on-screen pad'), select('touch', [['auto', tr('Automatic')], ['dpad', tr('Swipe + on-screen pad')], ['swipe', tr('Swipe only')], ['off', tr('Off')]], updateTouchpad)));
    t.append(row(tr('Gamepad'), tr('D-pad or left stick steers, A confirms, B goes back, Start pauses, Select toggles music'), el('span', 'hint', navigator.getGamepads ? tr('supported') : tr('not supported'))));
    body.append(t);
  } else if (state.settingsTab === 'look') {
    const th = group(tr('Theme'));
    const sw = el('div', 'swatches');
    for (const id of THEME_ORDER) {
      const theme = id === 'auto' ? null : THEMES[id];
      const b = el('button', 'swatch' + (s.theme === id ? ' on' : ''));
      b.type = 'button';
      const dots = el('div', 'dots');
      const cols = theme ? [theme.page[1], theme.board[0], theme.wall.base, theme.accent] : ['#aad66f', '#f2d391', '#e4f5fc', '#0f3a5c', '#3b2622', '#0e0b22'];
      cols.forEach((c) => { const i = el('i'); i.style.background = c; dots.append(i); });
      b.append(dots, document.createTextNode(theme ? tr(theme.name) : tr('Auto (per world)')));
      b.addEventListener('click', () => { S.set({ theme: id }); audio.play('move'); buildSettings(); });
      sw.append(b);
    }
    th.append(sw);
    body.append(th);
    const sk = group(tr('Worm skin'));
    const ws = el('div', 'swatches');
    for (const [id, skin] of Object.entries(SKINS)) {
      const b = el('button', 'swatch' + (s.skin === id ? ' on' : ''));
      b.type = 'button';
      const cv = el('canvas');
      cv.width = 240; cv.height = 80;
      drawLogoWorm(cv, id === 'custom' ? s.custom : skin, 0.6);
      b.append(cv, document.createTextNode(tr(skin.name)));
      b.addEventListener('click', () => { S.set({ skin: id }); audio.play('move'); buildSettings(); });
      ws.append(b);
    }
    sk.append(ws);
    if (s.skin === 'custom') {
      const color = (k) => {
        const i = el('input');
        i.type = 'color'; i.value = s.custom[k];
        i.addEventListener('input', () => S.set({ custom: { ...S.get().custom, [k]: i.value } }));
        i.addEventListener('change', () => buildSettings());
        return i;
      };
      sk.append(row(tr('Head colour'), null, color('a')));
      sk.append(row(tr('Tail colour'), null, color('b')));
      const pat = el('select');
      for (const [p, label] of Object.entries(PATTERNS)) { const o = el('option', null, tr(label)); o.value = p; pat.append(o); }
      pat.value = s.custom.pattern;
      pat.addEventListener('change', () => { S.set({ custom: { ...S.get().custom, pattern: pat.value } }); buildSettings(); });
      sk.append(row(tr('Pattern'), null, pat));
    }
    body.append(sk);
    const fx = group(tr('Effects'));
    fx.append(row(tr('Particles'), tr('Bursts, confetti and weather'), select('particles', [['high', tr('High')], ['low', tr('Low')], ['off', tr('Off')]])));
    fx.append(row(tr('Screen shake'), null, toggle('shake')));
    fx.append(row(tr('Board grid'), tr('Show cell lines'), toggle('grid')));
    fx.append(row(tr('CRT scanlines'), tr('Retro monitor look'), toggle('crt')));
    fx.append(row(tr('Eyes follow the fruit'), null, toggle('eyes')));
    fx.append(row(tr('Reduce motion'), tr('Calmer animations'), toggle('reducedMotion')));
    fx.append(row(tr('Show FPS'), null, toggle('showFps')));
    body.append(fx);
  } else if (state.settingsTab === 'sound') {
    const g = group(tr('Music'));
    g.append(row(tr('Background music'), tr('Every level has its own tune'), toggle('music')));
    g.append(row(tr('Music volume'), null, range('musicVolume')));
    body.append(g);
    const f = group(tr('Sound effects'));
    f.append(row(tr('Sound effects'), null, toggle('sounds')));
    f.append(row(tr('Effects volume'), null, range('soundVolume')));
    f.append(row(tr('Click on every turn'), null, toggle('turnClicks')));
    f.append(row(tr('Test'), null, button(tr('Play a sound'), 'small', () => audio.play('bonus'))));
    body.append(f);
  } else {
    const g = group(tr('Player'));
    const name = el('input');
    name.type = 'text'; name.maxLength = 16; name.value = s.name; name.placeholder = tr('Your name');
    name.addEventListener('change', () => { const v = name.value.trim(); if (!v || NAME_RE.test(v)) S.set({ name: v }); else toast(tr(NAME_HINT)); });
    g.append(row(tr('Name for the top 10'), null, name));
    g.append(row(tr('Difficulty'), null, select('difficulty', DIFFICULTIES.map((d) => [d.id, `${d.icon} ${tr(d.name)}`]))));
    body.append(g);
    const r = group(tr('Reset'));
    r.append(row(tr('Level progress'), tr('Lock all levels again'), button(tr('Reset progress'), 'small danger', () => { if (confirm(tr('Lock all levels again?'))) { S.resetProgress(); toast(tr('Progress reset.')); } })));
    r.append(row(tr('All settings'), tr('Back to the defaults'), button(tr('Reset settings'), 'small danger', () => { if (confirm(tr('Reset all settings?'))) { S.reset(server); buildSettings(); } })));
    body.append(r);
  }
}

function buildHelp() {
  const s = S.get();
  const k = (a) => s.keys[a].filter(Boolean).map(S.keyLabel).join(' / ');
  const body = $('#help-body');
  body.textContent = '';
  const g1 = group(tr('Goal'));
  g1.append(el('p', null, tr('Steer Walle to the fruit. Every fruit makes the worm longer. Eat enough fruit to clear the level; 30 levels in six worlds wait for you.')));
  g1.append(el('p', null, tr('Do not hit walls or your own tail. Beetles kill on a head-on bump and bite off your tail when they cross it.')));
  body.append(g1);
  const g2 = group(tr('Controls'));
  for (const [a, label] of [['up', N_('Up')], ['down', N_('Down')], ['left', N_('Left')], ['right', N_('Right')], ['pause', N_('Pause')], ['mute', N_('Music')], ['restart', N_('Restart (paused)')]]) {
    const p = el('p');
    p.append(document.createTextNode(tr(label) + ': '));
    p.append(el('kbd', null, k(a) || '—'));
    g2.append(p);
  }
  g2.append(el('p', null, tr('Touch: swipe. Gamepad: D-pad or stick.')));
  body.append(g2);
  const g3 = group(tr('Things you will meet'));
  const legend = (kind, text) => {
    const d = el('div', 'legend');
    const cv = el('canvas'); cv.width = cv.height = 68;
    cv.getContext('2d').drawImage(sprite(kind, 68), 0, 0);
    d.append(cv, el('span', null, text));
    return d;
  };
  g3.append(legend('apple', tr('Fruit: points and length. Eat quickly for a combo (up to ×5).')));
  g3.append(legend('star', tr('Golden star: bonus points, but only for a few seconds.')));
  g3.append(el('p', null, tr('◎ Portals take you to their twin.  ↔ Dashed edges wrap around.  🐞 Beetles patrol their paths.')));
  body.append(g3);
  const g4 = group(tr('Scoring'));
  g4.append(el('p', null, tr('Fruit gives 10 + 2 × level points, times the combo and the difficulty factor. Clearing a level quickly gives a speed bonus, and clearing it without losing a life a perfect bonus.')));
  g4.append(el('p', null, tr('The best ten rounds of each difficulty enter the Top 10.')));
  body.append(g4);
}

// --- actions (keyboard, gamepad, touch) ------------------------------------------------------------

const DIR = new Set(['up', 'down', 'left', 'right']);

function onAction(action, info = {}) {
  audio.unlock();
  music.resume();
  const g = state.game;
  if (action === 'mute') { S.set({ music: !S.get().music }); toast(S.get().music ? tr('Music on') : tr('Music off')); return; }

  // in game, no screen or card open: steer
  if (state.mode === 'game' && g && !g.paused && state.screen === null && (!state.card || state.card === 'clear')) {
    if (DIR.has(action)) { g.steer(action); return; }
    if (action === 'pause' || action === 'back') { pause(true); return; }
    if (action === 'tap') return;
    return;
  }
  if (state.mode === 'game' && g && g.paused && state.card === 'pause' && state.screen === null) {
    if (action === 'pause' || action === 'back') { pause(false); return; }
    if (action === 'restart') { startGame(g.startLevel); return; }
  }
  if (state.card === 'over' && (action === 'restart')) { startGame(g.startLevel); return; }
  if (action === 'tap') return;
  // menus: spatial navigation between buttons
  if (DIR.has(action)) { navigate(action); return; }
  if (action === 'confirm') {
    const a = document.activeElement;
    if (a && a !== document.body && a.click) a.click();
    else if (state.screen === 'menu') startGame(1);
    return;
  }
  if (action === 'back' || action === 'pause') {
    if (state.card === 'over') return;
    back();
  }
}

function navigate(dir) {
  const root = state.card ? $('#card') : state.screen ? $('#' + state.screen) : null;
  if (!root) return;
  const items = $$('button:not([disabled]), input, select', root).filter((e) => e.offsetParent !== null);
  if (!items.length) return;
  const cur = document.activeElement;
  if (cur && cur.tagName === 'INPUT' && cur.type === 'range' && (dir === 'left' || dir === 'right')) {
    cur.value = Number(cur.value) + (dir === 'right' ? 0.05 : -0.05);
    cur.dispatchEvent(new Event('input'));
    return;
  }
  if (cur && cur.tagName === 'SELECT' && (dir === 'left' || dir === 'right')) {
    const i = cur.selectedIndex + (dir === 'right' ? 1 : -1);
    if (i >= 0 && i < cur.options.length) { cur.selectedIndex = i; cur.dispatchEvent(new Event('change')); }
    return;
  }
  if (!items.includes(cur)) { items[0].focus(); audio.play('move'); return; }
  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bestScore = Infinity;
  for (const e of items) {
    if (e === cur) continue;
    const q = e.getBoundingClientRect();
    const x = q.left + q.width / 2, y = q.top + q.height / 2;
    const dx = x - cx, dy = y - cy;
    const main = dir === 'up' ? -dy : dir === 'down' ? dy : dir === 'left' ? -dx : dx;
    const cross = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
    if (main <= 4) continue;
    const score = main + cross * 2.2;
    if (score < bestScore) { bestScore = score; best = e; }
  }
  if (best) { best.focus(); best.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); audio.play('move'); }
}

let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

document.body.classList.add('menu-mode');
boot();
