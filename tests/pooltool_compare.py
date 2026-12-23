"""Optional numerical cross-check. Run from repo root with pooltool-billiards 1.0.1."""
import json
import subprocess
import numpy as np
from pooltool.physics.resolve.ball_ball.frictional_inelastic import _resolve_ball_ball
from pooltool.physics.evolve import evolve_ball_motion
from pooltool import constants

measured = json.loads(subprocess.check_output(["node", "-e", """
require('./app/assets/physics.js');
const P=CuePhysics,g=P.tableGeometry('pool'),samples=[];
for (const angle of [0,15,30,60,85]) {
  const t=angle*Math.PI/180;
  const a=P.ball(g,0,500,600),b=P.ball(g,1,500+2*g.r*Math.cos(t),600+2*g.r*Math.sin(t));
  a.vx=2000; a.wz=18;
  let hit;
  P.step(g,[a,b],{first:null,observe:e=>hit??=[a,b].map(o=>[o.vx/1000,o.vy/1000,o.vz/1000,o.wx,o.wy,o.wz])});
  samples.push(hit);
}
const a=P.ball(g,0,400,600),roll=[];
a.vx=900; a.wz=9;
for (let i=1;i<=5*P.HZ;i++) {
  P.step(g,[a],{});
  if ([.1,.5,1.5,5].includes(i/P.HZ)) roll.push([a.x/1000,a.vx/1000,a.wy,a.wz]);
}
console.log(JSON.stringify({samples,roll}));
"""]))
r, m = .028575, .17
for angle, result in zip([0,15,30,60,85],measured["samples"]):
    t=np.deg2rad(angle)
    a=np.array([[.5,.6,r],[2.,0.,0.],[0.,0.,18.]])
    b=np.array([[.5+2*r*np.cos(t),.6+2*r*np.sin(t),r],[0.,0.,0.],[0.,0.,0.]])
    friction=.009951+.108*np.exp(-1.088*abs(18*r-2*np.sin(t)))
    ref=np.array([rvw[1:].flatten() for rvw in _resolve_ball_ball(a,m,r,b,m,r,friction,.94)])
    print(angle,"degrees, max |dv|, |dw|",np.max(abs(ref-result)[:,:3]),np.max(abs(ref-result)[:,3:]))
    np.testing.assert_allclose(result,ref,atol=1e-9,rtol=0)
for dt, result in zip([.1,.5,1.5,5.],measured["roll"]):
    a=np.array([[.4,.6,r],[.9,0.,0.],[0.,0.,9.]])
    state,_=evolve_ball_motion(constants.sliding,a,r,m,.19,.04,.018,9.81,dt)
    ref=state[[0,1,2,2],[0,0,1,2]]
    print(dt,"s x,vx,wy,wz",result,"max delta",np.max(abs(ref-result)))
    np.testing.assert_allclose(result,ref,atol=1e-9,rtol=0)
