'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
require('../app/assets/physics.js');
const P = CuePhysics;
const state = () => ({first:null,potted:[],offTable:[]});

for (const mode of ['pool','snooker']) {
  const g = P.tableGeometry(mode);
  test(mode+' stroke energy, symmetry and power resolution', () => {
    for (const opening of [true,false]) {
      let last = 0;
      for (let i=1;i<=100;i++) {
        const a=P.ball(g,0,400,600);
        P.strike(g,a,0,i/100,0,0,opening);
        const center=P.energy(g,a);
        assert.ok(center>last);
        last=center;
        for(let j=1;j<=25;j++) {
          const d=P.MAX_SPIN*j/25;
          P.strike(g,a,0,i/100,.6*d,.8*d,opening);
          const e=P.energy(g,a),y=a.vy,w=a.wz;
          assert.ok(e<center && e>center*.70);
          P.strike(g,a,0,i/100,-.6*d,-.8*d,opening);
          assert.ok(Math.abs(P.energy(g,a)-e)<1e-10 && a.vy===-y && a.wz===-w);
        }
      }
    }
  });

  test(mode+' stun transfers normal speed, draw and follow change sign', () => {
    // Choose initial backspin so cloth torque removes it exactly at impact.
    const v=1600, t=.05, accel=g.sliding*9810, travel=v*t-accel*t*t/2;
    for(const spin of [-1,0,1]){
      const a=P.ball(g,0,600,600),b=P.ball(g,1,600+travel+2*g.r,600);
      a.vx=v;
      a.wy=(spin*1000-2.5*accel*t)/g.r;
      const s=state(),balls=[a,b];
      let sampled=false;
      s.observe=e=>{
        if(e.type!=='ball'||sampled)return;
        sampled=true;
        if(!spin)assert.ok(Math.abs(b.vx/(v-accel*t)-.97)<1e-8);
      };
      for(let j=0;j<P.HZ*.4;j++) P.step(g,balls,s);
      assert.ok(sampled);
      const dx=a.x-600-travel;
      if (spin) assert.ok(spin*dx>35, String(dx));
      else {
        const residual=(v-accel*t)*.03, rolling=residual*5/7;
        const stop=(residual**2-rolling**2)/(2*accel)+rolling**2/(2*g.rolling*9810);
        assert.ok(Math.abs(dx-stop)<1e-6, String(dx));
      }
    }
  });

  test(mode+' throw falls with cut speed and reverses across the centerline',()=>{
    function cut(speed,sign){
      const a=P.ball(g,0,500,600),b=P.ball(g,1,500+Math.sqrt(3)*g.r,600+sign*g.r);
      a.vx=speed;
      let angle;
      P.step(g,[a,b],{...state(),observe:e=>{
        if(e.type==='ball') angle=sign*Math.PI/6-Math.atan2(b.vy,b.vx);
      }});
      return angle;
    }
    assert.ok(cut(700,1)>cut(4500,1) && cut(4500,1)>0);
    assert.ok(Math.abs(cut(700,1)+cut(700,-1))<1e-10);
  });

  test(mode+' cloth landing couples sliding to rotation without adding energy',()=>{
    const a=P.ball(g,0,500,600);
    a.z+=.05;
    a.vz=-450;
    a.vx=1000;
    let landed=false;
    P.step(g,[a],{...state(),observe:e=>{
      if(e.type!=='bed')return;
      landed=true;
      assert.ok(a.vx<1000 && a.wy>0 && a.vz>0 && e.energy<e.before.energy);
    }});
    assert.ok(landed);
  });
}
