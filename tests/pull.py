from pathlib import Path
import os
from playwright.sync_api import sync_playwright
out=Path("dist/review")
out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv("CHROMIUM",r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"))
 for w,h,d in [(800,380,1),(1280,720,1),(915,412,2),(640,320,2)]:
  a=b.new_page(viewport=dict(width=w,height=h),device_scale_factor=d,has_touch=True)
  errors=[]
  a.on("pageerror",lambda e:errors.append(str(e)))
  a.add_init_script("""window.hits=[];window.feedback=[];window.CueAndroid={haptic:(...args)=>feedback.push([performance.now(),...args])};
  window.requestAnimationFrame=f=>window.frame=f;""")
  a.goto(Path("app/assets/index.html").resolve().as_uri())
  a.click("[data-session=practice]")
  a.click("[data-mode=pool]")
  a.evaluate("""() => {const strike=CuePhysics.strike;CuePhysics.strike=(...args)=>{strike(...args);hits.push([...args.slice(2),Math.hypot(args[1].vx,args[1].vy)])};frame(performance.now())}""")
  r=a.locator('#power').bounding_box()
  x,y=r['x']+14,r['y']+3
  def start():
   a.mouse.move(x,y)
   a.mouse.down()
  def move(n,initial=0):
   def pos(v):return v*.015 if v<=20 else .3+(v-20)*.00875
   a.mouse.move(x,y+(pos(n)-pos(initial))*r['height'])
   assert a.inner_text("#power-value")== (str(n)+"%" if n else ""), (w,n,a.inner_text("#power-value"),r)
  def snap(label):
   a.evaluate("frame(performance.now())")
   a.screenshot(path=out/f"{w}-{label}.png")
  snap(0)
  for n in [1,10,19,20,21,50,80,100,99,100,15,0]:
   start()
   move(n)
   if n in [10,21,50,80,100]:snap(n)
   if n<=20:
    a.mouse.up()
    assert a.is_enabled('#shoot')==bool(n)
    if n==20:snap("locked")
    if n:start();move(0,n);a.mouse.up()
   else:
    move(0)
    a.mouse.up()
  start();move(80);move(15);a.mouse.up()
  a.click('#aim-left');a.click('#spin',position=dict(x=20,y=15))
  assert a.is_enabled('#shoot')
  start();move(20,15);a.mouse.up()
  if w==800:
   a.evaluate("shoot.click();shoot.click()")
   label="manual"
  else:
   start();move(21,20);a.mouse.up()
   label="auto"
  a.evaluate("window.t=performance.now();frame(t+32)")
  assert not a.evaluate("hits.length")
  a.screenshot(path=out/f"{w}-{label}.png")
  a.evaluate("frame(t+100)")
  assert a.evaluate("hits.map(x=>x[1])")==([.2] if w==800 else [.21])
  angle,power,side,top,opening,speed=a.evaluate("hits[0]")
  offset2=min(1,(side**2+top**2)/.78**2)*.25
  expected=(60+1900*power+3390*power**2)/(1+offset2/(.4*(1+.17/.54)))
  assert abs(speed-expected)<1e-8 and angle!=3.141592653589793 and (side or top)
  assert len([f for f in a.evaluate("feedback") if f[1]=="strike"])==1
  assert not errors, errors
  print(w,r,a.evaluate("feedback"))
  a.close()
