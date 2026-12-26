// Built web app + synthetic requests only. No local services or credentials.
import {chromium} from 'playwright-core'
import {resolve,basename} from 'node:path'
import assert from 'node:assert/strict'

const root=resolve(process.argv[2]??'dist')
const browser=await chromium.launch({channel:'chrome',headless:true})
try {
  const page=await browser.newPage({serviceWorkers:'block'})
  const errors=[],requests=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    const interval=window.setInterval.bind(window)
    window.setInterval=(fn,n,...args)=>{
      if(n===60000){window.qualityTick=fn;return 0}
      return interval(fn,n,...args)
    }
  })
  const date='2026-01-03'
  const now=Date.parse(date+'T08:00:00Z')
  const full={now,martTime:now,cores:4,volume:[[date,8,200,100]],run:[],
    daily_resource:[],daily_storage:[],resource:[]}
  const status={manager:{running:true},incident:[],source:[]}
  let open=105
  await page.route('**/*',async r=>{
    const {origin,pathname}=new URL(r.request().url())
    if(origin!=='http://dashboard.invalid')return r.abort()
    if(pathname==='/'||/^\/assets\/[\w.-]+$/.test(pathname)){
      const path=pathname==='/'?'index.html':'assets/'+basename(pathname)
      return r.fulfill({path:resolve(root,path)})
    }
    requests.push(pathname)
    const quality=[['2026-01-02','checked','raw.context_frames','row_missing',210,105,0,0,open,false]]
    const json={...(pathname==='/api/refresh'?full:{}),...status,quality}
    return r.fulfill({json})
  })
  await page.goto('http://dashboard.invalid/')
  await page.waitForFunction(()=>typeof window.qualityTick==='function')
  const cells=page.getByRole('row').filter({hasText:'행 누락'}).locator('td')
  for(const n of [105,51,0]){
    open=n
    if(n!==105)await page.evaluate(()=>window.qualityTick())
    await page.waitForFunction(value=>[...document.querySelectorAll('tr')].some(r=>
      r.cells[0]?.textContent==='행 누락'&&r.cells[4]?.textContent===String(value)),n)
    assert.deepEqual((await cells.allTextContents()).slice(1,5),['210','105','50%',String(n)])
    assert.match(await page.locator('body').innerText(),/8건/)
  }
  assert.deepEqual(requests,['/api/refresh','/api/status','/api/status'])
  assert.deepEqual(errors,[])
  console.log('PASS 60s callback: occurrence 105 unchanged, open 105 -> 51 -> 0, one full refresh')
} finally {
  await browser.close()
}
