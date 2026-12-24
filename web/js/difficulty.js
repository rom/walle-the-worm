import { N_ } from './i18n.js';

// The six difficulty levels. speed is in cells per second.
export const DIFFICULTIES = [
  { id: 'super-easy', name: N_('Super Easy'), icon: '🐣', blurb: N_('Slow and forgiving: five lives and you can cross your own tail.'),
    speed: 4.2, speedStep: 0.05, maxSpeed: 6.5, lives: 5, growth: 1, selfCollide: false, scoreMul: 0.5,
    moverSpeed: 0.55, bonusChance: 0.45, bonusTime: 12, targetMul: 0.7, comboWindow: 7, startLength: 3 },
  { id: 'easy', name: N_('Easy'), icon: '🌱', blurb: N_('A relaxed pace with four lives.'),
    speed: 5.4, speedStep: 0.08, maxSpeed: 8, lives: 4, growth: 1, selfCollide: true, scoreMul: 0.75,
    moverSpeed: 0.7, bonusChance: 0.38, bonusTime: 10, targetMul: 0.85, comboWindow: 6, startLength: 4 },
  { id: 'normal', name: N_('Normal'), icon: '🐛', blurb: N_('The classic: three lives, steady speed-up.'),
    speed: 6.8, speedStep: 0.12, maxSpeed: 10.5, lives: 3, growth: 2, selfCollide: true, scoreMul: 1,
    moverSpeed: 0.85, bonusChance: 0.32, bonusTime: 8, targetMul: 1, comboWindow: 5, startLength: 4 },
  { id: 'hard', name: N_('Hard'), icon: '🔥', blurb: N_('Faster worm, longer growth, quicker beetles.'),
    speed: 8.2, speedStep: 0.15, maxSpeed: 12.5, lives: 3, growth: 3, selfCollide: true, scoreMul: 1.5,
    moverSpeed: 1, bonusChance: 0.28, bonusTime: 7, targetMul: 1.1, comboWindow: 4, startLength: 5 },
  { id: 'super-hard', name: N_('Super Hard'), icon: '💀', blurb: N_('Two lives. Reflexes required.'),
    speed: 10, speedStep: 0.17, maxSpeed: 14.5, lives: 2, growth: 3, selfCollide: true, scoreMul: 2,
    moverSpeed: 1.2, bonusChance: 0.24, bonusTime: 6, targetMul: 1.2, comboWindow: 3.5, startLength: 5 },
  { id: 'insane', name: N_('Insane'), icon: '☄️', blurb: N_('One life. Blazing speed. Good luck.'),
    speed: 12, speedStep: 0.2, maxSpeed: 17, lives: 1, growth: 4, selfCollide: true, scoreMul: 3,
    moverSpeed: 1.45, bonusChance: 0.2, bonusTime: 5, targetMul: 1.3, comboWindow: 3, startLength: 6 },
];

export function difficulty(id) {
  return DIFFICULTIES.find((d) => d.id === id) || DIFFICULTIES[2];
}

export function speedFor(diff, level, eaten) {
  return Math.min(diff.maxSpeed, diff.speed + diff.speedStep * (level - 1) + 0.04 * eaten);
}
