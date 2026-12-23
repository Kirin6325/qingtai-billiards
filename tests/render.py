"""Real rAF cadence and submission times. Run without other benchmark loads."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv("CHROMIUM",r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"))
    for mode in ("pool","snooker"):
        for renderer in ("canvas","webgl2"):
            a=b.new_page(viewport=dict(width=1280,height=720))
            a.add_init_script("""Object.defineProperty(window,'createCueView',{set:create=>window.factory=canvas=>{
                const view=create(canvas),draw=view.draw;
                window.data=[];window.gpu=[];
                view.draw=(...args)=>{
                  const t=performance.now();draw(...args);data.push([t,performance.now()-t]);
                  if(view.gpuMs!=null)gpu.push(view.gpuMs);
                };return view;
            },get:()=>factory})""")
            a.goto(Path("app/assets/index.html").resolve().as_uri()+"?renderer="+renderer)
            a.click("[data-session=practice]")
            a.click("[data-mode="+mode+"]")
            a.wait_for_timeout(300)
            a.evaluate("data.length=0")
            a.wait_for_timeout(300)
            idle=a.evaluate("data.length")
            r=a.locator('#power').bounding_box()
            a.mouse.move(r['x']+15,r['y']+3)
            a.mouse.down()
            a.mouse.move(r['x']+15,718,steps=15)
            a.mouse.up()
            a.wait_for_timeout(100)
            a.evaluate("data.length=gpu.length=0")
            a.wait_for_timeout(1500)
            result=a.evaluate("""()=>{
              const times=data.slice(1).map(([t],i)=>t-data[i][0]).sort((a,b)=>a-b);
              const submit=data.map(x=>x[1]).sort((a,b)=>a-b);
              const avg=arr=>arr.reduce((a,b)=>a+b,0)/arr.length;
              const pct=(arr,n)=>arr[Math.floor(arr.length*n)];
              return [table.dataset.renderer,1000/avg(times),avg(times),pct(times,.95),pct(times,.99),avg(submit),pct(submit,.95),avg(gpu)||null];
            }""")
            assert len(a.evaluate("data"))>1
            print(mode,"idle",idle,*[round(v,3) if isinstance(v,float) else v for v in result])
            a.close()
    b.close()
