"""Run from repository root. Requires Python Playwright, Chromium, JDK 17."""
from pathlib import Path
import os
import queue
import subprocess
import tempfile
import threading
import time
from playwright.sync_api import sync_playwright

assets = Path("app/assets").resolve()
url = "http://127.0.0.1:8765/play?room=432198"
edge = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
executable = os.getenv("CHROMIUM") or (str(edge) if edge.exists() else None)
def drag_in_d(page):
    rect=page.locator("#table").bounding_box()
    scale=min((rect["width"]-14)/(3569+240),(rect["height"]-14)/(1778+240))
    def point(x,y):
        return (rect["x"]+rect["width"]/2+(2832-3569/2+x)*scale,
                rect["y"]+rect["height"]/2+y*scale)
    for start,end in [((100,215),(170,45)),((170,45),(120,-140))]:
        page.mouse.move(*point(*start))
        page.mouse.down()
        page.mouse.move(*point(*end),steps=5)
        page.mouse.up()
        page.wait_for_function("p=>window.cueAt && Math.hypot(cueAt[0]-2832-p[0],cueAt[1]-889-p[1])<15",arg=list(end),timeout=2500)

track_cue="""Object.defineProperty(window,'createCueView',{set:create=>{
    window.make=canvas=>{
        const view=create(canvas), draw=view.draw;
        view.draw=(g,balls,...args)=>{window.cueAt=[balls[0].x,balls[0].y];draw(g,balls,...args)};
        return view;
    }
},get:()=>window.make});"""

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    subprocess.run(["javac", "-encoding", "UTF-8", "-d", tmp,
                    "app/java/cn/qingtai/billiards/RoomServer.java", "tests/BrowserRoomTestServer.java"], check=True)
    browser = p.chromium.launch(headless=True, executable_path=executable)
    errors = []
    lab = browser.new_page()
    lab.on("pageerror", lambda e: errors.append(str(e)))
    lab.goto(Path("tools/physics.html").resolve().as_uri())
    lab.locator("#go").click()
    lab.wait_for_function("events.length>0")
    lab.locator("#pause").click()
    lab.locator("#tick").click()
    assert not errors, errors
    lab.close()
    for session in ["practice","local"]:
        page=browser.new_page(viewport={"width":800,"height":380})
        page.add_init_script(track_cue)
        page.goto((assets/"index.html").as_uri())
        page.locator("[data-session="+session+"]").click()
        page.locator("[data-mode=snooker]").click()
        drag_in_d(page)
        page.close()
    for mode in ["pool", "snooker"]:
        proc = subprocess.Popen(["java", "-cp", tmp, "cn.qingtai.billiards.BrowserRoomTestServer", str(assets)],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        try:
            assert proc.stdout.readline().strip() == b"ready"
            events = queue.Queue()
            def read(source):
                for line in source:
                    events.put(line.decode().rstrip("\r\n").split("\t",1))
            threading.Thread(target=read,args=(proc.stdout,),daemon=True).start()
            host, guest = browser.new_page(), browser.new_page()
            for page in (host,guest):
                page.on("pageerror",lambda e: errors.append(str(e)))
            def publish(frame):
                proc.stdin.write(frame.encode()+b"\n")
                proc.stdin.flush()
            host.add_init_script(track_cue)
            host.expose_function("writeSnapshot",publish)
            host.add_init_script("""window.counts=[];window.draws=[];
              function sample(t){if(window.last?.moving)draws.push(t);requestAnimationFrame(sample)}
              requestAnimationFrame(sample);
              window.CueAndroid = {
                startRoom: () => cueNativeEvent('hosting',['432198',['192.168.1.2'],true]),
                publish: s => {window.last=JSON.parse(s); if(last.moving) counts.push([performance.now(),s.length]);writeSnapshot(s)}
              }""")
            guest.add_init_script("""let n=0,prev;
                const get=window.fetch;
                window.lost=window.stale=0;
                window.fetch=async (path,options)=>{
                  if (path!='/room/frame') return get(path,options);
                  n++;
                  if (n%9===0) {lost++;throw Error('simulated loss')}
                  if (n%5===0) await new Promise(resolve=>setTimeout(resolve,65));
                  if (prev && n%7===0) {stale++;return prev.clone()}
                  const r=await get(path,options);
                  prev=r.clone();
                  return r;
                };
                Object.defineProperty(window,'createCueView',{set:create=>{
                  window.make=canvas=>{
                    const view=create(canvas), draw=view.draw;
                    view.draw=(g,balls,...args)=>{
                      window.displayed=balls.map(b=>[b.id,b.x,b.y,b.z,b.sunk,b.pocket]);
                      draw(g,balls,...args);
                    };
                    return view;
                  }
                },get:()=>window.make});""")
            host.goto((assets/"index.html").as_uri()+"?debug=physics")
            host.locator("[data-session=host]").click()
            host.locator("#create-room").click()
            host.locator("[data-mode="+mode+"]").click()
            assert guest.request.post(url.split("/play")[0]+"/room/join",
                                      headers={"X-Cue-Protocol":"2/2/0.8.6","X-Room-Code":"432198"}).status==426
            guest.goto(url)
            def wait(condition):
                start = time.monotonic()
                while time.monotonic()-start<20:
                    while not events.empty():
                        host.evaluate("args=>cueNativeEvent(...args)",events.get())
                    if condition():
                        return
                    time.sleep(.025)
                raise AssertionError((errors,guest.locator("#notice").text_content()))
            wait(lambda: guest.locator("#game").is_visible() and host.locator("#shoot").is_enabled())
            if mode=="snooker":
                drag_in_d(host)
                wait(lambda: guest.evaluate("displayed[0][1]===%s && displayed[0][2]===%s" % tuple(host.evaluate("cueAt"))))
            host.locator("#power").evaluate("e=>{e.value=84;e.dispatchEvent(new Event('input'))}")
            host.locator("#shoot").click()
            wait(lambda: host.evaluate("counts.length>3 && !last.moving"))
            expected=host.evaluate("last.balls.map(b=>[b[0],b[1],b[2],b[5],b[4],b[6]])")
            wait(lambda: guest.evaluate("window.displayed")==expected)
            lost,stale=guest.evaluate("[lost,stale]")
            hz,size=host.evaluate("[(counts.length-1)*1000/(counts.at(-1)[0]-counts[0][0]),Math.max(...counts.map(c=>c[1]))]")
            assert lost and stale and size<16000 and not errors,errors
            fps=host.evaluate('(draws.length-1)*1000/(draws.at(-1)-draws[0])')
            print(mode,round(fps,1),'rAF/s',round(hz,1),"Hz peak chars",size,"losses",lost,"duplicates",stale,"exact final centers and pocket flags")
            host.close()
            guest.close()
        finally:
            proc.stdin.close()
            proc.wait(timeout=8)
    browser.close()
