'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../app/assets/physics.js');
const P = globalThis.CuePhysics;
const state = () => ({ first: null, potted: [], offTable: [] });

test('440 shots: first event or stopping point agrees with shadow shot', () => {
  let errors = 0,
    worst = 0,
    checked = 0;
  for (const mode of ['pool', 'snooker']) {
    const g = P.tableGeometry(mode);
    for (let i = 0; i < 220; i++) {
      const a = P.ball(g, 0, 400, 600),
        b = P.ball(g, 1, 1050, 600 + ((i * 17) % 129) - 64),
        bs = [a, b];
      let args = [0.02 * Math.sin(i), 0.18 + (0.82 * (i % 17)) / 16, 0.5 * Math.sin(i), 0.5 * Math.cos(i)];
      let h = P.preview(g, bs, args[0], args[2], args[3], args[1]);
      P.strike(g, a, ...args);
      let contact;
      let shot = { first: null, potted: [], offTable: [], observe: (e) => (contact ??= e) };
      for (let j = 0; j < 14 * P.HZ && !contact && P.step(g, bs, shot); j++);
      let gap = Math.hypot(h.x - (contact?.x ?? a.x), h.y - (contact?.y ?? a.y));
      worst = Math.max(worst, gap);
      if (gap > 1e-6 || !!h.target !== (contact?.type === 'ball')) {
        if (errors++ < 3) console.log(mode, i, gap, contact?.type, h.target?.id);
      }
      checked++;
    }
  }
  console.log({ errors, worst, checked });
  assert.equal(errors, 0);
});

test('pocket matrix: both tables, all mouths, 5 angles, 4 speeds and 7 offsets', () => {
  const stats = {};
  let worst = 0;
  for (const mode of ['pool', 'snooker']) {
    const g = P.tableGeometry(mode);
    for (const p of g.pockets)
      for (const offset of [-32, -18, -10, 0, 10, 18, 32])
        for (const angle of [-30, -10, 0, 10, 30])
          for (const speed of [290, 700, 2100, 5300]) {
            const t = (angle * Math.PI) / 180,
              c = Math.cos(t),
              s = Math.sin(t),
              dx = -p.inwardX * c + p.inwardY * s,
              dy = -p.inwardY * c - p.inwardX * s;
            const b = P.ball(g, 1, p.mouthX - p.inwardY * offset - 120 * dx, p.mouthY + p.inwardX * offset - 120 * dy);
            if (b.x < g.r || b.y < g.r || b.x > g.w - g.r || b.y > g.h - g.r) continue;
            Object.assign(b, { vx: speed * dx, vy: speed * dy, wx: (-speed * dy) / g.r, wy: (speed * dx) / g.r });
            let events = [],
              st = {
                potted: [],
                offTable: [],
                observe: (e) => {
                  if (events.length < 12) events.push(e.type);
                }
              };
            let j = 0;
            while (j++ < 5 * P.HZ && P.step(g, [b], st) && !st.degenerate);
            let name = st.degenerate
              ? 'stall'
              : st.offTable.length
                ? 'off'
                : st.potted.length
                  ? 'pot'
                  : b.over >= 0
                    ? 'hang'
                    : 'table';
            stats[name] = (stats[name] || 0) + 1;
            if (events.filter((x) => x === 'jaw').length >= 2) stats.rattle = (stats.rattle || 0) + 1;
            if (events.includes('jaw') && name === 'table') stats.reject = (stats.reject || 0) + 1;
            assert.ok(Number.isFinite(b.z + b.x + b.y));
            if (['stall', 'off', 'hang'].includes(name) && stats[name] < 4)
              console.log(mode, p.index, angle, offset, speed, events, b.z, b.over);
          }
  }
  console.log(stats);
  assert.ok(stats.pot > 0 && stats.rattle > 0 && stats.reject > 0);
  assert.equal((stats.stall || 0) + (stats.hang || 0) + (stats.off || 0), 0);
});

for (const mode of ['pool', 'snooker']) {
  const g = P.tableGeometry(mode);
  test(mode + ' slow roll stays supported before the lip', () => {
    for (const p of g.pockets) {
      const b = P.ball(g, 0, p.mouthX + p.inwardX * (6 - p.shelf), p.mouthY + p.inwardY * (6 - p.shelf));
      const speed = Math.sqrt(2 * g.rolling * 9810 * 5);
      b.vx = -p.inwardX * speed;
      b.vy = -p.inwardY * speed;
      b.wx = -b.vy / g.r;
      b.wy = b.vx / g.r;
      const s = state();
      for (let i = 0; i < P.HZ && P.step(g, [b], s); i++);
      assert.equal(b.z, g.r);
      assert.ok(!b.sunk && !b.vx && !b.vy);
      assert.ok(Math.abs(Math.hypot(b.x - p.mouthX, b.y - p.mouthY) - (p.shelf - 1)) < 1e-7);
    }
  });
  test(mode + ' split hit is symmetric and dissipative', () => {
    const bs = [
      P.ball(g, 0, 500, 500),
      ...[-1, 1].map((k, i) => P.ball(g, i + 1, 500 + Math.sqrt(3) * g.r, 500 + k * g.r))
    ];
    bs[0].vx = 1800;
    let count = 0;
    P.step(g, bs, {
      ...state(),
      observe: (e) => {
        count++;
        assert.ok(e.energy <= e.before.energy);
        assert.ok(Math.abs(bs.reduce((t, b) => t + b.vx, 0) - 1800) < 1e-7);
      }
    });
    assert.equal(count, 2);
    assert.ok(Math.abs(bs[0].vy) < 1e-7 && Math.abs(bs[1].vx - bs[2].vx) < 1e-7);
  });
  test(mode + ' thin high speed cuts at varying phases of a tick', () => {
    for (let i = 0; i < 240; i++) {
      const x = 900 + (i % 19),
        y = 2 * g.r * (1 - 10 ** (-1 - (i % 5)));
      const a = P.ball(g, 0, 400, 600),
        b = P.ball(g, 1, x, 600 + y);
      let first;
      const s = { ...state(), observe: (e) => (first ??= e) };
      P.strike(g, a, 0, 1, 0, 0);
      for (let j = 0; j < P.HZ / 6 && !first; j++) P.step(g, [a, b], s);
      assert.equal(s.first, 1);
      assert.ok(Math.abs(first.x - x + Math.sqrt(4 * g.r * g.r - y * y)) < 1e-6);
      assert.ok(first.energy <= first.before.energy + 1e-10);
    }
  });
  test(mode + ' break deterministic for 30/60/90/120/144 Hz batches', () => {
    function run(hz) {
      const balls = P.rack(g),
        s = state();
      P.strike(g, balls[0], Math.atan2(balls[1].y - balls[0].y, balls[1].x - balls[0].x), 1, 0.12, -0.14);
      let steps = 0,
        moving = true;
      for (let frame = 1; moving && frame <= hz * 20; frame++) {
        while (moving && steps < Math.floor((frame * P.HZ) / hz)) {
          moving = P.step(g, balls, s);
          steps++;
        }
      }
      assert.ok(!moving && !s.degenerate && !s.offTable.length);
      return { balls, s, steps };
    }
    const baseline = run(30);
    for (const hz of [60, 90, 120, 144]) assert.deepEqual(run(hz), baseline);
  });
}

test('scratch, restore and strike again without stale lip state', () => {
  const g = P.tableGeometry('pool'),
    b = P.ball(g, 0, g.w / 2, 200),
    s = state();
  P.strike(g, b, -Math.PI / 2, 0.4, 0, 0);
  for (let i = 0; i < P.HZ * 8 / 3 && P.step(g, [b], s); i++);
  assert.deepEqual(s.potted, [0]);
  P.restoreCue(g, [b], 'table');
  assert.equal(b.over, -1);
  P.strike(g, b, Math.PI, 0.3, 0, 0);
  for (let i = 0; i < P.HZ / 2 && P.step(g, [b], s); i++);
  assert.equal(b.z, g.r);
  assert.equal(b.sunk, false);
});
