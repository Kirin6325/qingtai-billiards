"""Verify the final frame, including cue overlap and a blank table cache."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

edge = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM") or (str(edge) if edge.exists() else None))
    for renderer in ("canvas", "webgl2"):
        page = browser.new_page(viewport={"width": 960, "height": 432}, device_scale_factor=2)
        page.goto(Path("app/assets/index.html").resolve().as_uri()+"?renderer="+renderer)
        page.click("[data-session=practice]")
        page.click("[data-mode=snooker]")
        page.wait_for_function("table.width > 400")
        for mode in ("snooker", "pool"):
            result = page.evaluate("""mode => {
              const c = document.createElement('canvas');
              table.replaceWith(c);
              c.id='table';
              const view=createCueView(c);
              const ctx=c.getContext('2d');
              const g=CuePhysics.tableGeometry(mode);
              const x=g.w/2, y=g.h/2;
              const cue=CuePhysics.ball(g,0,x,y);
              const target=CuePhysics.ball(g,mode==='snooker'?'red-1':3,x-220,y);
              target.orientation=[0,Math.SQRT1_2,0,Math.SQRT1_2];
              const balls=[cue,target];
              const aim={angle:0,power:0,side:0,isLegal:()=>true};
              const scale=Math.min((c.clientWidth-14)/(g.w+2*g.rail),(c.clientHeight-14)/(g.h+2*g.rail))*2;
              function pixel(dx,dy) {
                return Array.from(ctx.getImageData(Math.floor(c.width/2+dx*scale),
                  Math.floor(c.height/2+dy*scale),1,1).data);
              }
              const samples=[];
              function sample(a) {
                view.draw(g,balls,a);
                samples.push([pixel(100,100),pixel(-220,0),pixel(-220,16),pixel(100,-y-55)]);
              }
              sample(null);
              sample(aim);
              sample({...aim,power:.6});
              sample({...aim,fade:.25,x,y});
              const draw=ctx.drawImage.bind(ctx);
              let dropped=0;
              ctx.drawImage=(source,...args)=>{
                if(source.width===c.width && source.getContext('2d')){dropped++;return;}
                draw(source,...args);
              };
              sample(aim);
              sample(null);
              ctx.drawImage=draw;
              c.dispatchEvent(new Event('contextrestored'));
              sample(aim);
              return {samples,dropped,renderer:c.dataset.renderer};
            }""",mode)
            assert result["renderer"]==renderer and result["dropped"]==1,result
            for i,(cloth,shaft,ball,rail) in enumerate(result["samples"]):
                assert cloth[3]==255 and cloth[1]>cloth[0]+30,cloth
                assert rail[3]==255 and rail[0]>rail[1],rail
                assert ball[0]>ball[1]+30,ball
                if i in (0,5):
                    assert shaft[0]>shaft[1]+60,shaft
                else:
                    assert shaft[1]>90 and shaft[0]>shaft[2]+25,(i,shaft)
            print(renderer,mode,"cloth, rail, ball and cue pixels OK")
        page.close()
    browser.close()
