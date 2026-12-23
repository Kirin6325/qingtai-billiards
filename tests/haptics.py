"""Inject deterministic physics events into the real game loop, leaving rules intact."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM',r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'))
    for case in ['continue','normal','foul','thin','timeout','cancel','hidden','no-motor']:
        a=b.new_page(viewport=dict(width=800,height=380))
        a.add_init_script("""window.records=[];window.requestAnimationFrame=f=>window.chart=f;
          window.CueAndroid={startRoom:()=>cueNativeEvent('hosting',['432198',[],false]),
            publish:s=>window.state=JSON.parse(s), haptic:(type,intensity)=>records.push([type,performance.now(),intensity])}""")
        a.goto(Path('app/assets/index.html').resolve().as_uri())
        a.click('[data-session=host]')
        a.click('#create-room')
        a.click('[data-mode=pool]')
        a.evaluate("cueNativeEvent('connected','')")
        a.evaluate("""scenario=>{
          window.startTime=performance.now();
          if(scenario==='no-motor')delete CueAndroid.haptic;
          let n=0;
          CuePhysics.step=(g,balls,shot)=>{
            n++;
            if(n>=1 && scenario!=='foul'){shot.first=1;shot.firstImpulse=scenario==='thin'?5:900}
            if(n===2 && scenario==='continue')shot.potted.push(1,2);
            if(n===3 && scenario==='continue')shot.potted.push(3);
            shot.railAfterContact=true;
            return n<4;
          }
        }""",case)
        if case=='continue':
            a.click('#spin',position=dict(x=20,y=12))
            assert a.evaluate("spin.style.getPropertyValue('--spin-y')!=='50%'")
        r=a.locator('#power').bounding_box()
        x,y=r['x']+10,r['y']+4
        a.mouse.move(x,y);a.mouse.down();a.mouse.move(x,y+r['height']*.5625)
        if case=='timeout':
            a.evaluate('chart(startTime+31000)')
        a.mouse.up()
        if case=='cancel':a.evaluate("window.dispatchEvent(new Event('blur'))")
        a.evaluate('window.t=performance.now()+100;chart(t)')
        if case=='hidden':a.evaluate("Object.defineProperty(document,'hidden',{value:true})")
        for n in range(1,5):
            a.evaluate("n=>{window.mock=t+n*200;performance.now=()=>mock;chart(t+n*1000/1200)}",n)
        result=a.evaluate("records.map(r=>r[0])")
        expected={'continue':['strike','contact','pot'],'normal':['strike','contact','turn'],
                  'foul':['strike','turn'],'thin':['strike','turn'],'timeout':['turn'],
                  'cancel':[],'hidden':['strike'],'no-motor':[]}
        assert result==expected[case],(case,result)
        if case=='continue':
            assert a.evaluate("state.aim.top===0 && state.aim.side===0")
        print(case,result)
        a.close()
    b.close()
