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
      P.strike(g, cue, a + 0.04 * Math.sin(i), 1, 0.5 * Math.cos(i), 0.56 * Math.sin(i));
      let j = 0;
      while (j++ < 5400 && P.step(g, bs, st) && !st.degenerate) {
        for (let k = 0; k < bs.length; k++)
          for (let l = 0; l < k; l++) {
            const a = bs[k],
              b = bs[l];
            if (a.sunk || b.sunk) continue;
            const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
            if (d < 4 * g.r ** 2) maxOverlap = Math.max(maxOverlap, 2 * g.r - Math.sqrt(d));
          }
      }
      if (j >= 5400 || st.degenerate) stalls++;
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
