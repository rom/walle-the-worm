// Visual themes (one per world plus extras) and worm skins.
import { N_ } from './i18n.js';

export const THEMES = {
  meadow: {
    name: N_('Mellow Meadow'), page: ['#0e3b2c', '#1f6b45', '#8fd16a'], board: ['#aad66f', '#a1cf66'], frame: '#5a8f3a',
    wall: { base: '#7b6a58', hi: '#a8937a', lo: '#4f4235', style: 'stone' }, grid: 'rgba(40,80,20,0.10)',
    accent: '#ffd23f', ambient: 'petals', shadow: 'rgba(30,60,10,0.35)', hud: '#ffffff',
  },
  desert: {
    name: N_('Sunburnt Dunes'), page: ['#4a1d0d', '#b0532a', '#f6c177'], board: ['#f2d391', '#eccb84'], frame: '#c78f4b',
    wall: { base: '#c06b34', hi: '#e8a065', lo: '#7d3c18', style: 'sand' }, grid: 'rgba(120,70,20,0.10)',
    accent: '#ffef9f', ambient: 'sand', shadow: 'rgba(110,60,10,0.35)', hud: '#fff6e0',
  },
  glacier: {
    name: N_('Glimmering Glacier'), page: ['#0b2a4a', '#2d6ea3', '#bfe8ff'], board: ['#e4f5fc', '#d8eff9'], frame: '#8cc7e6',
    wall: { base: '#78b4d8', hi: '#e9fbff', lo: '#3d7ca6', style: 'ice' }, grid: 'rgba(60,120,170,0.12)',
    accent: '#a8f0ff', ambient: 'snow', shadow: 'rgba(40,90,140,0.30)', hud: '#ffffff',
  },
  abyss: {
    name: N_('Azure Abyss'), page: ['#020b1f', '#06325a', '#0f6b8f'], board: ['#0f3a5c', '#0d3453'], frame: '#16557c',
    wall: { base: '#ff7f6e', hi: '#ffc2b5', lo: '#b2423a', style: 'coral' }, grid: 'rgba(120,220,255,0.07)',
    accent: '#5ef1ff', ambient: 'bubbles', shadow: 'rgba(0,10,30,0.45)', hud: '#d9fbff',
  },
  volcano: {
    name: N_('Molten Mountain'), page: ['#120405', '#4a0d0a', '#c2410c'], board: ['#3b2622', '#35211d'], frame: '#5c2b1f',
    wall: { base: '#231719', hi: '#4a3337', lo: '#0c0708', style: 'lava', glow: '#ff5a1f' }, grid: 'rgba(255,120,40,0.06)',
    accent: '#ff9b3d', ambient: 'embers', shadow: 'rgba(0,0,0,0.5)', hud: '#ffe2c9',
  },
  neon: {
    name: N_('Neon Nexus'), page: ['#05010f', '#1a0838', '#3c0d6b'], board: ['#0e0b22', '#110d29'], frame: '#2b1d5c',
    wall: { base: '#1a1040', hi: '#ff3bd4', lo: '#0a0620', style: 'neon', glow: '#ff3bd4', glow2: '#36e6ff' }, grid: 'rgba(54,230,255,0.08)',
    accent: '#36e6ff', ambient: 'sparks', shadow: 'rgba(0,0,0,0.55)', hud: '#f3e8ff',
  },
  lcd: {
    name: N_('Retro LCD'), page: ['#1c2412', '#33401d', '#4f5f2c'], board: ['#9bbc0f', '#9bbc0f'], frame: '#6f8a0a',
    wall: { base: '#0f380f', hi: '#306230', lo: '#0f380f', style: 'pixel' }, grid: 'rgba(15,56,15,0.10)',
    accent: '#c4e05a', ambient: 'none', shadow: 'rgba(15,56,15,0.0)', hud: '#e0f8d0', pixel: true,
    forceSkin: { a: '#0f380f', b: '#306230', pattern: 'solid' }, fruitTint: '#0f380f',
  },
  candy: {
    name: N_('Candy Land'), page: ['#4b1248', '#c2408f', '#ffc6e5'], board: ['#fff0f7', '#ffe4f1'], frame: '#f7a8cf',
    wall: { base: '#ff8fc8', hi: '#ffd6ec', lo: '#c94f92', style: 'candy' }, grid: 'rgba(200,80,140,0.08)',
    accent: '#7ff3ff', ambient: 'petals', shadow: 'rgba(150,40,100,0.25)', hud: '#ffffff',
  },
  contrast: {
    name: N_('High Contrast'), page: ['#000000', '#000000', '#000000'], board: ['#000000', '#0a0a0a'], frame: '#ffffff',
    wall: { base: '#ffffff', hi: '#ffffff', lo: '#bbbbbb', style: 'plain' }, grid: 'rgba(255,255,255,0.12)',
    accent: '#ffff00', ambient: 'none', shadow: 'rgba(0,0,0,0)', hud: '#ffffff',
    forceSkin: { a: '#ffe600', b: '#ffb000', pattern: 'solid' },
  },
};

export const THEME_ORDER = ['auto', 'meadow', 'desert', 'glacier', 'abyss', 'volcano', 'neon', 'lcd', 'candy', 'contrast'];

export const SKINS = {
  walle: { name: N_('Walle Green'), a: '#8be36a', b: '#2f9e55', pattern: 'gradient' },
  coral: { name: N_('Coral Reef'), a: '#ffb199', b: '#ff4f6d', pattern: 'gradient' },
  ocean: { name: N_('Deep Ocean'), a: '#7fe7ff', b: '#2b6cff', pattern: 'gradient' },
  bee: { name: N_('Bumblebee'), a: '#ffd23f', b: '#2b2118', pattern: 'stripes' },
  candy: { name: N_('Candy Cane'), a: '#ffffff', b: '#ff3b6b', pattern: 'stripes' },
  rainbow: { name: N_('Rainbow'), a: '#ff0000', b: '#0000ff', pattern: 'rainbow' },
  night: { name: N_('Night Crawler'), a: '#b48cff', b: '#3a1f7a', pattern: 'spots' },
  lava: { name: N_('Lava Lamp'), a: '#ffcf3f', b: '#ff3d00', pattern: 'gradient' },
  custom: { name: N_('Custom'), a: '#7ed957', b: '#2e8b57', pattern: 'gradient' },
};

export const PATTERNS = { solid: N_('Solid'), gradient: N_('Gradient'), stripes: N_('Stripes'), spots: N_('Spots'), rainbow: N_('Rainbow') };

export function themeFor(settingTheme, worldId) {
  const id = settingTheme === 'auto' || !THEMES[settingTheme] ? worldId : settingTheme;
  return { id, ...THEMES[id] };
}

// --- colour helpers --------------------------------------------------------------

export function hexToRgb(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
  const n = m ? parseInt(m[1], 16) : 0x888888;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
}

export function shade(c, amt) {
  return amt >= 0 ? mix(c, '#ffffff', amt) : mix(c, '#000000', -amt);
}

export function rgba(c, a) {
  const [r, g, b] = hexToRgb(c);
  return `rgba(${r},${g},${b},${a})`;
}

export function hsl(h, s, l) { return `hsl(${h},${s}%,${l}%)`; }
