"""Replay burst deliveries and delayed aiming snapshots through the guest entry."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(os.getenv("CUE_ASSETS", "app/assets"))
edge = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM") or (str(edge) if edge.exists() else None))
    page = browser.new_page()
    def serve(route):
        path = route.request.url.split("/")[-1].split("?")[0]
        route.fulfill(path=assets/("index.html" if path=="play" else path))
    page.route("http://room.test/**", serve)
    page.add_init_script("""window.now=1000;
        performance.now=()=>now;
        window.requestAnimationFrame=fn=>window.render=fn;
        window.fetch=async path=>path.endsWith('join')?new Response('seat'):new Response(null,{status:204});
        window.WebSocket=class {
          constructor(){window.channel=this;this.readyState=1;this.bufferedAmount=0;}
          send() {}
        };
        Object.defineProperty(window,'createCueView',{set:create=>window.make=canvas=>{
          const view=create(canvas);
          view.draw=(g,balls)=>window.position=balls[0].x;
          return view;
        },get:()=>make});""")
    page.goto("http://room.test/play?room=432198")
    page.wait_for_function("window.channel", polling=20)
    result=page.evaluate(r"""()=>{
        const g=CuePhysics.tableGeometry('pool');
        const rules=CueRules.newState('pool',false);
        const f={v:'3/3/0.11.0',matchId:'test',round:1,frame:0,shotId:1,revision:1,pauseVersion:2,
          tick:0,contacts:[],events:[],mode:'pool',rules,moving:false,clockRunning:true,
          balls:CuePhysics.rack(g).map(b=>[b.id,b.x,b.y,0,false,b.z,-1,b.orientation,0,0,0,0])};
        function send(){
          f.frame++;
          channel.onmessage({data:JSON.stringify(f)});
        }
        const labels=[];
        for(const [elapsed,delay] of [[0,0],[1005,0],[1010,95],[1030,0],[2005,0],[2010,80]]){
          window.now=1000+elapsed;
          f.pauseCooldown=f.clockRemaining=30000-elapsed+delay;
          f.aim={angle:elapsed/1000,power:0,side:0,top:0};
          send();
          render(now);
          labels.push(document.getElementById('emergency').textContent.match(/\d+/)[0]);
        }
        f.moving=true;
        f.revision++;
        f.clockRunning=false;
        f.balls[0][9]=1000;
        const positions=[];
        for(let ms=0;ms<=1800;ms+=10){
          window.now=4000+ms;
          if(ms%90===0){
            for(let time=Math.max(0,ms-60);time<=ms;time+=30){
              f.tick=time*1.2;
              f.balls[0][1]=400+time;
              send();
            }
          }
          render(now);
          if(ms>=450)positions.push(position);
        }
        const steps=positions.slice(1).map((x,i)=>x-positions[i]);
        return {labels,stops:steps.filter(x=>x<=0).length,max:Math.max(...steps)};
    }""")
    print(result)
    assert result["labels"]==["30","29","29","29","28","28"]
    assert result["stops"]==0 and result["max"]<=12
    browser.close()
