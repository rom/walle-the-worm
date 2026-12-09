// Player settings and progress, kept in localStorage.
const KEY = 'walle.settings.v1';
const PROGRESS = 'walle.progress.v1';

export const ACTIONS = [
  { id: 'up', label: 'Up' },
  { id: 'down', label: 'Down' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
  { id: 'pause', label: 'Pause / resume' },
  { id: 'confirm', label: 'Confirm / start' },
  { id: 'mute', label: 'Music on / off' },
  { id: 'restart', label: 'Restart round' },
];

export const DEFAULT_KEYS = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  pause: ['KeyP', 'Escape'],
  confirm: ['Enter', 'Space'],
  mute: ['KeyM', ''],
  restart: ['KeyR', ''],
};

const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function defaults(server = {}) {
  return {
    name: '',
    difficulty: server.defaultDifficulty || 'normal',
    theme: server.defaultTheme || 'auto',
    skin: 'walle',
    custom: { a: '#7ed957', b: '#2e8b57', pattern: 'gradient' },
    keys: structuredClone(DEFAULT_KEYS),
    music: server.music !== false,
    musicVolume: 0.55,
    sounds: server.sounds !== false,
    soundVolume: 0.8,
    turnClicks: false,
    grid: false,
    particles: 'high',
    shake: !reduced,
    crt: false,
    reducedMotion: reduced,
    showFps: false,
    touch: 'auto',
    eyes: true,
  };
}

function merge(base, saved) {
  if (!saved || typeof saved !== 'object') return base;
  for (const k of Object.keys(base)) {
    if (!(k in saved)) continue;
    const b = base[k], s = saved[k];
    if (b && typeof b === 'object' && !Array.isArray(b)) base[k] = merge(b, s);
    else if (Array.isArray(b) && Array.isArray(s)) base[k] = s.slice(0, b.length).map(String);
    else if (typeof b === typeof s) base[k] = s;
  }
  return base;
}

let current = defaults();
const listeners = new Set();

export function load(server) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* private mode */ }
  current = merge(defaults(server), saved);
  return current;
}

export function get() { return current; }

export function set(patch) {
  current = merge(current, patch);
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* ignore */ }
  for (const fn of listeners) fn(current);
}

export function reset(server) {
  current = defaults(server);
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  for (const fn of listeners) fn(current);
}

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// actionForCode maps a KeyboardEvent.code to an action.
export function actionForCode(code) {
  for (const [a, codes] of Object.entries(current.keys)) if (codes.includes(code)) return a;
  return null;
}

export function bindKey(action, slot, code) {
  const keys = structuredClone(current.keys);
  // a key belongs to one action only
  for (const a of Object.keys(keys)) keys[a] = keys[a].map((c) => (c === code ? '' : c));
  keys[action][slot] = code;
  set({ keys });
}

export function keyLabel(code) {
  if (!code) return '—';
  const names = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', Escape: 'Esc', Enter: 'Enter',
    ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl', AltLeft: 'L-Alt', AltRight: 'R-Alt',
    Backspace: 'Bksp', Tab: 'Tab', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
  };
  if (names[code]) return names[code];
  let m = /^Key([A-Z])$/.exec(code); if (m) return m[1];
  m = /^Digit(\d)$/.exec(code); if (m) return m[1];
  m = /^Numpad(.+)$/.exec(code); if (m) return 'Num ' + m[1];
  return code;
}

// --- progress: highest unlocked level per difficulty, local bests ----------

export function progress() {
  try { return JSON.parse(localStorage.getItem(PROGRESS) || '{}') || {}; } catch { return {}; }
}

function saveProgress(p) { try { localStorage.setItem(PROGRESS, JSON.stringify(p)); } catch { /* ignore */ } }

export function unlocked(diff) { return Math.max(1, (progress().unlocked || {})[diff] || 1); }

export function unlock(diff, level) {
  const p = progress();
  p.unlocked = p.unlocked || {};
  if ((p.unlocked[diff] || 1) < level) { p.unlocked[diff] = level; saveProgress(p); }
}

export function localBest(diff) { return (progress().best || {})[diff] || 0; }

export function recordBest(diff, score) {
  const p = progress();
  p.best = p.best || {};
  if ((p.best[diff] || 0) < score) { p.best[diff] = score; saveProgress(p); return true; }
  return false;
}

export function resetProgress() { saveProgress({}); }
