"""Exercise the actual match loop and canvas with a controlled display clock."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

edge = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
executable = os.getenv("CHROMIUM") or (str(edge) if edge.exists() else None)
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=executable)
    for mode in ["pool","snooker"]:
        results = []
        for hz, stall in [(60,0), (90,0), (120,0), (144,0), (120,11)]:
            page = browser.new_page(viewport={"width":1280,"height":720})
            page.add_init_script("""const raf = window.requestAnimationFrame.bind(window);
            window.requestAnimationFrame = fn => {
              if (fn.name === 'chartFrame') { window.frame = fn; return 1; }
              return raf(fn);
            };""")
            page.goto(Path("app/assets/index.html").resolve().as_uri())
            page.locator("[data-session=practice]").click()
            page.locator("[data-mode="+mode+"]").click()
            result = page.evaluate("""([hz, stall]) => {
              const start = performance.now();
              frame(start);
              const power = document.getElementById("power");
              power.value = 100;
              power.dispatchEvent(new Event('input'));
              const ctx = document.getElementById("table").getContext('2d');
              const clear = ctx.clearRect.bind(ctx);
              const step = CuePhysics.step;
              let ticks=0, draws=0, balls;
              ctx.clearRect = (...args) => { draws++; clear(...args); };
              CuePhysics.step = (g, bs, shot) => { balls=bs; ticks++; return step(g,bs,shot); };
              document.getElementById("shoot").click();
              const times=[];
              for(let i=1;i<=hz;i++){
                if (i > 30 && i <= 30 + stall) continue;
                const t=performance.now();
                frame(start+1000*i/hz);
                times.push(performance.now()-t);
              }
              return {ticks,draws,balls,p95:times.sort((a,b)=>a-b)[Math.floor(.95*times.length)]};
            }""",[hz,stall])
            print(mode,hz,result["draws"],"draws",result["ticks"],"steps, JS p95 ms",round(result["p95"],3))
            assert result["draws"] == hz-stall and result["ticks"] == 1200
            results.append(result["balls"])
            page.close()
        assert all(balls == results[0] for balls in results)
    browser.close()
