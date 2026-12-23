const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../app/assets/physics.js');
const P=CuePhysics;
test('10000 seeded spinning bank shots, normal to grazing incidence',()=>{
  let seed=110023, contacts=0;
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  for(const mode of ['pool','snooker']){
    const g=P.tableGeometry(mode);
    for(let i=0;i<5000;i++){
      const id=seed;
      const b=P.ball(g,0,g.w*(.15+.2*random()),Math.sqrt(g.r**2-(g.cushionHeight-g.r)**2)+.01);
      const bs=[b];
      P.strike(g,b,-.06-random()*3.02,.1+random()*.9,random()*1.5-.75,random()*1.5-.75,true);
      const state={first:null,potted:[],offTable:[],observe:e=>{
        if(e.type==='rail')contacts++;
        if(e.before) assert.ok(e.energy<=e.before.energy+1e-10,mode+' '+id);
      }};
      const before=contacts;
      for(let j=0;j<24;j++) P.step(g,bs,state);
      assert.ok(contacts>before,mode+" "+id);
      assert.ok(!state.degenerate && Number.isFinite(P.energy(g,b)),mode+' '+id);
    }
  }
  assert.ok(contacts>=10000);
});

test('centered hit transfers speed and the spin selector limits the effective tip offset', () => {
  for (const mode of ['pool', 'snooker']) {
    const g = P.tableGeometry(mode);
    const cue = P.ball(g, 0, 400, 600);
    const object = P.ball(g, 1, 800, 600);
    const balls = [cue, object];
    const shot = {first: null, potted: [], offTable: []};
    P.strike(g, cue, 0, .5, 0, 0);
    for (let tick = 0; tick < P.HZ && shot.first === null; tick++) P.step(g, balls, shot);
    assert.equal(shot.first, 1);
    assert.ok(object.vx > 20 * Math.abs(cue.vx));
    for (const [side, top] of [[0, .78], [0, -.78], [.6, .6]]) {
      const ball = P.ball(g, 0, 400, 600);
      P.strike(g, ball, 0, .5, side, top);
      const speed = Math.hypot(ball.vx, ball.vy);
      const surfaceSpeed = g.r * Math.hypot(ball.wx, ball.wy, ball.wz);
      assert.ok(Math.abs(surfaceSpeed / speed - 1.25) < 1e-10);
      assert.ok(Math.sign(ball.wy) === Math.sign(top));
    }
  }
});
