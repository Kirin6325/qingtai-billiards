"""Edge/Chromium input, GPU fallback and practice-only shadow simulation."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM",r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"))
    for renderer in ["webgl2","exception","compile","canvas"]:
        a=b.new_page(viewport={"width":915,"height":412},has_touch=True)
        errors=[]
        a.on("pageerror",lambda e:errors.append(str(e)))
        a.add_init_script("""window.h=[]; window.CueTouch={haptic:(...args)=>h.push(args)};
        window.strikes=[]; window.previews=[];
        const orig=HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext=function(k,...args){
          if(k==='webgl2')window.ballCanvas=this;
          if(k==='webgl2' && location.search.includes('exception'))throw Error('no gpu'); return orig.call(this,k,...args)
        }
        if(location.search.includes('compile')) WebGL2RenderingContext.prototype.getShaderParameter=()=>false;
        Object.defineProperty(window,'createCueView',{set:f=>window.make=c=>{
          const view=f(c),draw=view.draw;
          view.draw=(g,bs,aim,area,path)=>{
            window.positions=bs.map(b=>[b.x,b.y]);
            if(path)previews.push(path);draw(g,bs,aim,area,path)
          };
          return view;
        },get:()=>make});""")
        a.goto(Path("app/assets/index.html").resolve().as_uri()+"?debug=physics&preview=1&renderer="+renderer)
        a.click('[data-session=practice]')
        a.click('[data-mode=pool]')
        a.wait_for_function("window.positions")
        original=a.evaluate('positions')
        r=a.locator("#power").bounding_box()
        x,y=r['x']+20,r['y']+5
        session=a.context.new_cdp_session(a)
        def touch(kind,*values):
            session.send("Input.dispatchTouchEvent",{"type":"touch"+kind,"touchPoints":[dict(id=i,x=x+10*i,y=y+v*r["height"]) for i,v in enumerate(values)]})
        assert a.get_attribute("#table","data-renderer")==("webgl2" if renderer=="webgl2" else "canvas")
        if renderer=="webgl2":
            a.evaluate("ballCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
            a.wait_for_function("table.dataset.renderer==='canvas'")
        for event in ['pointercancel','lostpointercapture','blur','orientationchange','visibilitychange','pause']:
            a.mouse.move(x,y);a.mouse.down();a.mouse.move(x,y+.7*r['height'])
            if event=='pause':
                a.evaluate("document.getElementById('room-open').click()")
                a.mouse.up()
                a.click("#continue")
            elif event=='visibilitychange':
                a.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            elif event in ['blur','orientationchange']:
                a.evaluate("e=>window.dispatchEvent(new Event(e))",event)
            else:
                a.evaluate("e=>power.dispatchEvent(new PointerEvent(e,{pointerId:1}))",event)
            a.mouse.up()
            assert a.is_disabled('#shoot') and not a.inner_text('#power-value'),event
        touch('Start',0);touch('Move',.7);touch('Start',.7,.1);touch('End')
        touch('Start',0);touch('Move',.7);touch('Cancel')
        a.wait_for_timeout(120)
        assert a.evaluate("h.length===0 && !power.disabled"),(errors,a.evaluate("[h,power.disabled,power.dataset.state]"))
        touch("Start",0);touch("Move",.3);touch("End")
        assert a.inner_text("#power-value")=="20%"
        a.wait_for_function('previews.length>0')
        assert a.evaluate("positions")==original
        assert a.evaluate("h.length===0")
        a.evaluate("document.querySelector('#center-hit').click()")
        a.mouse.move(x,y);a.mouse.down()
        for pos in [1,.99125,1,.99125,1]:
            a.mouse.move(x,y+pos*r['height']*.7)
            a.wait_for_timeout(60)
        a.mouse.up()
        a.wait_for_timeout(900)
        events=a.evaluate("h.map(e=>e[0])")
        assert events.count("full")==events.count("strike")==1,events
        assert events.count("contact")<=1 and events.count("pot")<=1 and len(events)<=4,events
        assert a.evaluate("positions")!=original and not errors,errors
        print(renderer,events)
        a.close()
    b.close()
