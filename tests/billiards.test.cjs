'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
require('../app/assets/physics.js');
require('../app/assets/rules.js');
const P = globalThis.CuePhysics;
const R = globalThis.CueRules;

function roll(g, ball, vx, vy) {
  Object.assign(ball, {vx, vy, wx: -vy / g.r, wy: vx / g.r});
}

function play(g, balls, shot, limit = 8 * P.HZ) {
  for (let tick = 0; tick < limit; tick++) if (!P.step(g, balls, shot)) return;
  assert.fail('The shot did not settle');
}

test('the target label follows each player’s assigned pool group and the snooker ball on', () => {
  const pool = R.newState('pool', false);
  const balls = P.rack(P.tableGeometry('pool'));
  assert.equal(R.targetLabel(pool, balls, 'pool'), '任意目标球');
  pool.opening = false;
  assert.equal(R.targetLabel(pool, balls, 'pool'), '全色球或花色球');
  pool.groups = ['solid', 'stripe'];
  assert.equal(R.targetLabel(pool, balls, 'pool'), '全色球');
  pool.turn = 1;
  assert.equal(R.targetLabel(pool, balls, 'pool'), '花色球');
  for (const ball of balls) if (R.group(ball.id) === 'stripe') ball.sunk = true;
  assert.equal(R.targetLabel(pool, balls, 'pool'), '黑八');

  const snooker = R.newState('snooker', false);
  assert.equal(R.targetLabel(snooker, [], 'snooker'), '红球');
  snooker.phase = 'color';
  assert.equal(R.targetLabel(snooker, [], 'snooker'), '任意彩球');
  snooker.phase = 'clear';
  snooker.clear = 5;
  assert.equal(R.targetLabel(snooker, [], 'snooker'), '黑球');
});

for (const mode of ['pool', 'snooker']) {
  test(`${mode}: the object-ball guide ignores intervening balls and stops at the rail or pocket`, () => {
    const g = P.tableGeometry(mode);
    const diameter = 2 * g.r;
    const target = P.ball(g, 1, g.w / 2, g.h / 2);
    const cue = P.ball(g, 0, target.x - 300, target.y);
    function lengthFor(balls) {
      const hit = P.ray(g, balls, 0, 0);
      assert.equal(hit.target, target);
      return Math.hypot(hit.objectPath.x - hit.objectPath.startX, hit.objectPath.y - hit.objectPath.startY);
    }
    const maxLength = mode === 'snooker' ? 8.5 : 5;
    for (const [offset, length] of [[0, maxLength], [Math.sqrt(.75), (1 + maxLength) / 2], [1 - 1e-9, 1]]) {
      cue.y = target.y - offset * diameter;
      assert.ok(Math.abs(lengthFor([cue, target]) / diameter - length) < .001);
    }
    cue.y = target.y;
    const blocker = P.ball(g, 2, target.x + diameter * 1.75, target.y);
    assert.ok(Math.abs(lengthFor([cue, target, blocker]) - diameter * maxLength) < 1e-8);

    target.x = g.w - diameter * 3;
    cue.x = target.x - diameter * 3;
    const rail = P.ray(g, [cue, target], 0, 0).objectPath;
    const railReach = Math.sqrt(g.r * g.r - (g.cushionHeight - g.r) ** 2);
    assert.ok(Math.abs(rail.x - (g.w - railReach)) < 1e-8);

    target.x = cue.x = g.w / 2;
    target.y = diameter * 2;
    cue.y = diameter * 5;
    const pocket = P.ray(g, [cue, target], -Math.PI / 2, 0).objectPath;
    const middle = g.pockets[1];
    assert.ok(Math.abs(pocket.y - (middle.mouthY - middle.shelf)) < 1e-8);
  });

  test(`${mode}: the cue guide branches only after first ball contact and shows the contact tangent independently of power and top spin`, () => {
    const g = P.tableGeometry(mode);
    const diameter = 2 * g.r;
    const target = P.ball(g, 1, g.w / 2, g.h / 2);
    const cue = P.ball(g, 0, target.x - 250, target.y - diameter * .5);
    const clean = P.ray(g, [cue, target], 0, 0);
    for (const power of [.01,.45,1]) for (const top of [-.7,0,.7]) {
      assert.deepEqual(P.ray(g,[cue,target],0,0,top,power),clean);
    }
    const u = clean.cuePath.x - clean.x, v = clean.cuePath.y - clean.y;
    assert.ok(Math.abs(u*(target.x-clean.x)+v*(target.y-clean.y)) < 1e-8);
    assert.ok(Math.abs(u*(clean.objectPath.x-target.x)+v*(clean.objectPath.y-target.y)) < 1e-8);
    assert.equal(clean.target, target);
    assert.ok(clean.cuePath.x > clean.x && clean.cuePath.y < clean.y);
    assert.equal(P.ray(g, [cue, target], -Math.PI / 2, 0).cuePath, undefined);

    const blocker = P.ball(g, 2, clean.x + (clean.cuePath.x - clean.x) * .8, clean.y + (clean.cuePath.y - clean.y) * .8);
    const blocked = P.ray(g, [cue, target, blocker], 0, 0);
    assert.equal(blocked.target, target);
    assert.ok(blocked.cuePath.distance < clean.cuePath.distance);

    cue.x = target.x - diameter * 1.25;
    cue.y = target.y;
    assert.equal(P.ray(g,[cue,target],0,0,-.65,.9).cuePath, undefined);
    const draw = P.preview(g, [cue, target], 0, 0, -.65, .9);
    const follow = P.preview(g, [cue, target], 0, 0, .65, .9);
    assert.ok(draw.cuePath.x < draw.x && follow.cuePath.x > follow.x);
    assert.ok(Math.abs(draw.cuePath.y - draw.y) < 1e-8 && Math.abs(follow.cuePath.y - follow.y) < 1e-8);
  });

  test(`${mode}: measured jaw gaps and the pocket axes match the table dimensions`, () => {
    const g = P.tableGeometry(mode);
    const [cornerWidth, middleWidth, cushionTop] = mode === 'pool' ? [84, 86, 42] : [83, 87, 39.5];
    const jaws = g.cushions.flatMap(({path}) => path);
    assert.equal(g.cushionTop, cushionTop);
    for (const p of g.pockets) {
      const isMiddle = p.inwardX === 0;
      const [a, b] = p.tips.map(([x, y]) => jaws.find(jaw => Math.hypot(x - jaw[0], y - jaw[1]) < 1e-8));
      assert.ok(a && b);
      assert.ok(Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1]) - (isMiddle ? middleWidth : cornerWidth)) < 1e-8);
      if (isMiddle) {
        assert.equal(p.mouthX, g.w / 2);
      } else {
        const insetX = Math.min(p.mouthX, g.w - p.mouthX);
        const insetY = Math.min(p.mouthY, g.h - p.mouthY);
        assert.ok(Math.abs(insetX - insetY) < 1e-8);
      }
      const lip = p.slate[Math.floor(p.slate.length / 2)];
      assert.ok(P.isCloth(g, lip[0] + p.inwardX, lip[1] + p.inwardY));
      assert.ok(!P.isCloth(g, lip[0] - p.inwardX, lip[1] - p.inwardY));
    }
  });

  test(`${mode}: all six pockets catch a centered slow or hard rolling ball`, () => {
    const g = P.tableGeometry(mode);
    for (const p of g.pockets) {
      for (const speed of [650, 5300]) {
        const ball = P.ball(g, 1, p.mouthX + p.inwardX * 160, p.mouthY + p.inwardY * 160);
        roll(g, ball, -speed * p.inwardX, -speed * p.inwardY);
        const shot = R.begin(R.newState(mode, true), [ball], mode);
        let droppedBeforePot = false;
        for (let tick = 0; tick < P.HZ && !ball.sunk; tick++) {
          P.step(g, [ball], shot);
          if (ball.z < g.r && !ball.sunk) droppedBeforePot = true;
        }
        assert.equal(droppedBeforePot, true);
        assert.deepEqual(shot.potted, [ball.id]);
        assert.deepEqual(shot.offTable, []);
      }
    }
  });

  test(`${mode}: the guide ends on the slate lip or on the rounded jaw as the shot moves off center`, () => {
    const g = P.tableGeometry(mode);
    for (const p of g.pockets) {
      const dx = -p.inwardX;
      const dy = -p.inwardY;
      const aim = Math.atan2(dy, dx);
      const center = P.ball(g, 0, p.mouthX - dx * 190, p.mouthY - dy * 190);
      const drop = P.ray(g, [center], aim, 0);
      assert.ok(Math.abs(drop.distance - (190 + p.shelf)) < 1e-8);
      for (const side of [-1, 1]) {
        const offset = side * p.width * .375;
        const cue = P.ball(g, 0, center.x + dy * offset, center.y - dx * offset);
        const jaw = P.ray(g, [cue], aim, 0);
        assert.ok(jaw.distance < 190);
        roll(g, cue, dx * 900, dy * 900);
        const shot = {...R.begin(R.newState(mode, true), [cue], mode), first: 1};
        for (let tick = 0; tick < P.HZ / 3 && !shot.railAfterContact; tick++) P.step(g, [cue], shot);
        assert.ok(shot.railAfterContact);
        assert.ok(Math.hypot(cue.x - jaw.x, cue.y - jaw.y) < 3);
        assert.equal(cue.pocket, -1);
        assert.equal(cue.z, g.r);
      }
    }
  });

  test(`${mode}: a hard glancing shot cannot pass through the middle pocket liner`, () => {
    const g = P.tableGeometry(mode);
    const p = g.pockets[1];
    for (const [turn, offset] of [[-55, 35], [-40, 35], [40, -35], [55, -35]]) {
      const angle = -Math.PI / 2 + turn * Math.PI / 180;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const target = P.ball(g, 1, p.mouthX - offset - dx * 110, p.mouthY - dy * 110);
      roll(g, target, dx * 5300, dy * 5300);
      const shot = R.begin(R.newState(mode, true), [target], mode);
      play(g, [target], shot);
      assert.deepEqual(shot.offTable, []);
      assert.ok(target.sunk || P.isCloth(g, target.x, target.y));
    }
  });

  test(`${mode}: a break settles without passing through the rack or cushions`, () => {
    const g = P.tableGeometry(mode);
    const balls = P.rack(g);
    const cue = balls[0];
    const head = balls[1];
    const shot = R.begin(R.newState(mode, false), balls, mode);
    P.strike(g, cue, Math.atan2(head.y - cue.y, head.x - cue.x), .94, 0, 0);
    play(g, balls, shot);
    assert.ok(shot.first !== null);
    assert.deepEqual(shot.offTable, []);
    assert.ok(balls.every(ball => ball.sunk || ball.z === g.r && P.isCloth(g, ball.x, ball.y)));
  });
}

test('a ball high enough above another does not register a collision in the overhead projection', () => {
  const g = P.tableGeometry('pool');
  const cue = P.ball(g, 0, 665, 500);
  cue.z = g.r * 5;
  cue.vx = 1000;
  const target = P.ball(g, 1, 700, 500);
  const shot = R.begin(R.newState('pool', false), [cue, target], 'pool');
  play(g, [cue, target], shot);
  assert.equal(shot.first, null);
  assert.equal(target.x, 700);
  assert.equal(cue.z, g.r);
});

test('a rolling sphere turns by distance over radius around the axis across its path', () => {
  const g = P.tableGeometry('pool');
  for (const [vx, vy] of [[600, 0], [0, -600], [400, 400]]) {
    const b = P.ball(g, 0, 1200, 450);
    roll(g, b, vx, vy);
    const shot = R.begin(R.newState('pool', true), [b], 'pool');
    for (let i = 0; i < .06 * P.HZ; i++) P.step(g, [b], shot);
    const halfAngle = Math.hypot(b.x - 1200, b.y - 450) / (2 * g.r);
    const speed = Math.hypot(vx, vy);
    const expected = [-vy / speed * Math.sin(halfAngle), vx / speed * Math.sin(halfAngle), 0, Math.cos(halfAngle)];
    assert.ok(b.orientation.every((value, i) => Math.abs(value - expected[i]) < 1e-9));
  }
});

test('side spin changes the ball orientation without losing unit length', () => {
  const g = P.tableGeometry('pool');
  const b = P.ball(g, 0, 1200, 450);
  P.strike(g, b, 0, .3, .5, 0);
  const shot = R.begin(R.newState('pool', true), [b], 'pool');
  P.step(g, [b], shot);
  assert.ok(b.orientation[2] < 0);
  assert.ok(Math.abs(Math.hypot(...b.orientation) - 1) < 1e-9);
});

test('guest interpolation stays normalized when equivalent orientations have opposite quaternion signs', () => {
  const q = P.normalizeOrientation([1, 0, 0, 1]);
  const mid = P.blendOrientation(q, q.map(value => -value), .5);
  assert.ok(mid.every((value, i) => Math.abs(value - q[i]) < 1e-9));
  assert.ok(Math.abs(Math.hypot(...mid) - 1) < 1e-9);
});

test('a rolling ball uses the same cushion profile as the guide and bank angle changes with side spin', () => {
  const g = P.tableGeometry('pool');
  function rebound(spin) {
    const cue = P.ball(g, 0, 700, 150);
    roll(g, cue, 0, -1500);
    cue.wz = spin;
    const shot = R.begin(R.newState('pool', true), [cue], 'pool');
    const expected = P.ray(g, [cue], -Math.PI / 2, 0);
    // Compare at TOI. The remainder of the slice is now integrated after rebound.
    let contact;
    shot.observe = e => { if (e.type === 'rail') contact = e.y; };
    for (let tick = 0; tick < P.HZ * 4 / 15 && cue.vy < 0; tick++) P.step(g, [cue], shot);
    assert.ok(cue.vy > 0);
    assert.ok(Math.abs(contact - expected.y) < 1e-8);
    return cue.vx;
  }
  assert.ok(rebound(-65) * rebound(65) < 0);
});

test('an airborne ball leaving across a straight rail is out rather than potted', () => {
  const g = P.tableGeometry('snooker');
  const ball = P.ball(g, 1, 600, 75);
  ball.z = g.r * 4;
  ball.vy = -1400;
  const shot = R.begin(R.newState('snooker', true), [ball], 'snooker');
  play(g, [ball], shot);
  assert.deepEqual(shot.potted, []);
  assert.deepEqual(shot.offTable, [1]);
});

function snooker(phase, first, potted, clear = 0) {
  const g = P.tableGeometry('snooker');
  const balls = P.rack(g);
  const state = {...R.newState('snooker', false), phase, clear, inHand: false};
  const shot = {...R.begin(state, balls, 'snooker'), first, potted};
  for (const ball of balls) if (potted.includes(ball.id)) ball.sunk = true;
  return {state, legal: id => R.firstBallLegal(state, balls, 'snooker', id, shot),
    finish: () => R.finish(g, state, balls, shot, false), balls};
}

test('the first legally contacted color is ball on without prior nomination', () => {
  for (const [index, id] of R.colorIds.entries()) {
    const {state, legal, finish, balls} = snooker('color', id, [id]);
    assert.ok(R.colorIds.every(legal));
    assert.equal(legal('red-0'), false);
    finish();
    assert.deepEqual(state.score, [index + 2, 0]);
    assert.equal(balls.find(ball => ball.id === id).sunk, false);
  }
});

test('wrong first contacts and a different color or red falling are fouls', () => {
  for (const [first, potted, penalty] of [['red-0', ['yellow'], 4], ['yellow', ['black'], 7], ['blue', ['red-0'], 5]]) {
    const {state, finish} = snooker('color', first, potted);
    finish();
    assert.deepEqual(state.score, [0, penalty]);
    assert.equal(state.turn, 1);
  }
});

test('the final colors still have to be struck and potted in order', () => {
  const {state, legal, finish} = snooker('clear', 'green', ['green']);
  assert.equal(legal('yellow'), true);
  assert.equal(legal('green'), false);
  finish();
  assert.deepEqual(state.score, [0, 4]);
  assert.equal(state.clear, 0);
});

test('snooker opening allows repeated D placements and excludes occupied spots in all sessions', () => {
  const g = P.tableGeometry('snooker');
  for (const practice of [true,false]) {
    const balls = P.rack(g), rules = R.newState('snooker',practice);
    const area = () => R.placementArea(rules,'snooker',practice);
    assert.equal(area(),'d');
    for (const [x,y] of [[110,150],[200,-120],[0,100],[292,0]]) {
      assert.ok(P.canPlaceCue(g,balls,g.baulk+x,g.h/2+y,area()));
      Object.assign(balls[0],P.ball(g,0,g.baulk+x,g.h/2+y));
    }
    for (const [x,y] of [[0,0],[-1,100],[293,0],[210,210]]) {
      assert.equal(P.canPlaceCue(g,balls,g.baulk+x,g.h/2+y,area()),false);
    }
    rules.inHand=false;
    assert.equal(area(),null);
  }
});
