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

function play(g, balls, shot, limit = 2400) {
  for (let tick = 0; tick < limit; tick++) if (!P.step(g, balls, shot)) return;
  assert.fail('The shot did not settle');
}

for (const mode of ['pool', 'snooker']) {
  test(`${mode}: all six pockets catch a centered slow or hard rolling ball`, () => {
    const g = P.tableGeometry(mode);
    for (const p of g.pockets) {
      for (const speed of [650, 5300]) {
        const ball = P.ball(g, 1, p.x + p.inwardX * 200, p.y + p.inwardY * 200);
        roll(g, ball, -speed * p.inwardX, -speed * p.inwardY);
        const shot = R.begin(R.newState(mode, true), [ball], mode);
        let droppedBeforePot = false;
        for (let tick = 0; tick < 300 && !ball.sunk; tick++) {
          P.step(g, [ball], shot);
          if (ball.z < g.r && !ball.sunk) droppedBeforePot = true;
        }
        assert.equal(droppedBeforePot, true);
        assert.deepEqual(shot.potted, [ball.id]);
        assert.deepEqual(shot.offTable, []);
      }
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

test('a rolling ball uses the same cushion profile as the guide and bank angle changes with side spin', () => {
  const g = P.tableGeometry('pool');
  function rebound(spin) {
    const cue = P.ball(g, 0, 700, 150);
    roll(g, cue, 0, -1500);
    cue.wz = spin;
    const shot = R.begin(R.newState('pool', true), [cue], 'pool');
    const expected = P.ray(g, [cue], -Math.PI / 2, 0);
    for (let tick = 0; tick < 80 && cue.vy < 0; tick++) P.step(g, [cue], shot);
    assert.ok(cue.vy > 0);
    assert.ok(Math.abs(cue.y - expected.y) < 1);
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
