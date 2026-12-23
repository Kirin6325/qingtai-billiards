'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../app/assets/physics.js');
const P = CuePhysics;
test('120 full-power breaks with varying side and top spin stay bounded', () => {
  let total = 0,
    maxOverlap = 0,
    stalls = 0,
    off = 0,
    energy = 0,
    bad = 0;
  for (const mode of ['pool', 'snooker']) {
    const g = P.tableGeometry(mode);
    for (let i = 0; i < 60; i++) {
      const bs = P.rack(g),
        cue = bs[0],
        a = Math.atan2(bs[1].y - cue.y, bs[1].x - cue.x);
      const st = {
        first: null,
        potted: [],
        offTable: [],
        observe: (e) => {
          if (e.before) energy = Math.max(energy, e.energy - e.before.energy);
        }
      };
      P.strike(g, cue, a + 0.04 * Math.sin(i), 1, 0.5 * Math.cos(i), 0.56 * Math.sin(i), true);
      let j = 0;
      while (j++ < 18 * P.HZ && P.step(g, bs, st) && !st.degenerate) {
        for (let k = 0; k < bs.length; k++)
          for (let l = 0; l < k; l++) {
            const a = bs[k],
              b = bs[l];
            if (a.sunk || b.sunk) continue;
            const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
            if (d < 4 * g.r ** 2) maxOverlap = Math.max(maxOverlap, 2 * g.r - Math.sqrt(d));
          }
      }
      if (j >= 18 * P.HZ || st.degenerate) stalls++;
      if (bs.some((b) => !Number.isFinite(b.x + b.y + b.z))) bad++;
      off += st.offTable.length;
      total++;
    }
  }
  console.log({ total, maxOverlap, stalls, off, energy, bad });
  assert.equal(stalls + off + bad, 0);
  assert.ok(maxOverlap < 0.01);
  assert.ok(energy < 1e-9);
});

test('centered and near-centered full breaks distribute the impulse through the pack', () => {
  const g = P.tableGeometry('pool');
  for (const offset of [0, -0.001, 0.001, -0.004, 0.004]) {
    const balls = P.rack(g),
      start = P.rack(g);
    const shot = { first: null, potted: [], offTable: [] };
    P.strike(g, balls[0], Math.PI + offset, 1, 0, 0, true);
    const incident = balls[0].vx;
    let sampled = false;
    shot.observe = (e) => {
      if (sampled || e.type !== 'ball') return;
      sampled = true;
      assert.ok(e.energy <= e.before.energy);
      const [dx, dy, dz] = e.bedDelta;
      assert.ok(Math.hypot(dx, dy) <= g.sliding * dz + 1e-9);
      for (const [i,key] of ['vx','vy','vz'].entries())
        assert.ok(Math.abs(balls.reduce((sum,b) => sum+b[key],0) - e.before.speed[i] - e.bedDelta[i]) < 1e-6);
    };
    let tick = 0;
    while (tick++ < 18 * P.HZ && P.step(g, balls, shot));
    assert.ok(tick < 18 * P.HZ && !shot.degenerate && sampled && incident < -8000);
    assert.equal(shot.first, 1);
    assert.equal(shot.offTable.length, 0);
    const spread = balls.filter((b, i) => i > 0 && Math.hypot(b.x - start[i].x, b.y - start[i].y) > 200);
    assert.ok(spread.length >= 10, 'Only ' + spread.length + ' balls spread at ' + offset);
  }
});
test('break power does not alter regular shots or snooker', () => {
  for (const mode of ['pool', 'snooker']) {
    const g = P.tableGeometry(mode);
    for (const power of [0.01, 0.45, 0.7, 0.9, 1]) {
      const a = P.rack(g)[0],
        b = P.rack(g)[0];
      P.strike(g, a, 0, power, 0, 0, false);
      P.strike(g, b, 0, power, 0, 0, true);
      assert.equal(a.vx, 60 + power * (1900 + 3390 * power));
      if (mode === 'snooker' || power <= 0.7) assert.deepEqual(a, b);
    }
  }
});
