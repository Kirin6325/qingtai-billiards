'use strict';
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');
const before = process.argv.includes('--before');
const source = before
  ? execFileSync('git', ['show', '2f0f716:app/assets/physics.js'], { encoding: 'utf8' })
  : require('node:fs').readFileSync('app/assets/physics.js', 'utf8');
vm.runInThisContext(source);
const P = globalThis.CuePhysics;
const shot = () => ({ first: null, potted: [], offTable: [] });
for (const mode of ['pool', 'snooker']) {
  const g = P.tableGeometry(mode);
  const errors = [];
  let missed = 0;
  const times = [];
  for (let i = 0; i < 240; i++) {
    const x = 900 + (i % 19);
    const balls = [P.ball(g, 0, 400, 600), P.ball(g, 1, x, 600 + 2 * g.r * (1 - 10 ** (-1 - (i % 5))))];
    const state = shot();
    const start = performance.now();
    const hit = P.ray(g, balls, 0, 0, 0, 1);
    times.push(performance.now() - start);
    state.observe = (e) => {
      if (e.type === 'ball' && state.contact === undefined) state.contact = e.x;
    };
    P.strike(g, balls[0], 0, 1, 0, 0);
    for (let j = 0; j < 1 / (6 * P.STEP) && state.first === null; j++) P.step(g, balls, state);
    if (state.first === null) missed++;
    else errors.push(Math.abs((state.contact ?? balls[0].x) - hit.x));
  }
  const fullAim = [],
    rack = P.rack(g);
  for (let i = 0; i < 180; i++) {
    const start = performance.now();
    P.ray(g, rack, Math.PI + (i - 90) * 0.00065, 0, 0.35, 0.82);
    fullAim.push(performance.now() - start);
  }
  const rackTimes = [];
  for (let i = 0; i < 12; i++) {
    const balls = P.rack(g);
    const state = shot();
    const start = performance.now();
    P.strike(g, balls[0], Math.atan2(balls[1].y - balls[0].y, balls[1].x - balls[0].x), 1, 0, 0);
    for (let j = 0; j < Math.round(1 / P.STEP); j++) P.step(g, balls, state);
    rackTimes.push(performance.now() - start);
  }
  const percentile = (a, p) => a.sort((x, y) => x - y)[Math.floor(p * a.length)];
  console.log({
    mode,
    missed,
    firstContactErrorMax: Math.max(...errors),
    fullAimP95ms: percentile(fullAim, 0.95),
    aimP95ms: percentile(times, 0.95),
    breakSecondMedianMs: percentile(rackTimes, 0.5)
  });
}
