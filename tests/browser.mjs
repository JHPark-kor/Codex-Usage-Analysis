import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import assert from 'node:assert/strict'
import {mkdir,readFile,stat} from 'node:fs/promises'
import {resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'

if (process.env.DASHBOARD_ALLOW_INTEGRATION !== '1') {
  throw Error('연동 시험은 로컬 마트를 갱신하고 화면 파일을 만듭니다. 시험 환경에서만 DASHBOARD_ALLOW_INTEGRATION=1로 실행하세요.')
}
const dir=resolve('outputs/checks')
await mkdir(dir,{recursive:true})
const base='http://127.0.0.1:4178'
const exe=resolve(process.argv[2]||'src-tauri/target/release/codex-usage-dashboard.exe')
await stat(exe)
const child=spawn(exe,['--web'],{windowsHide:true,stdio:'ignore'})
let browser
try {
  for(let i=0;i<60;i++){
    assert.equal(child.exitCode,null,'server startup')
    try{if((await fetch(base)).ok)break}catch{}
    await sleep(150)
  }
  assert.equal(child.exitCode,null)
  const post=(action,h={})=>fetch(base+'/api/'+action,{method:'POST',headers:{'x-codex-dashboard':'1',...h}})
  assert.equal((await post('snapshot',{Origin:'https://example.invalid'})).status,403)
  assert.equal((await fetch(base+'/api/status',{method:'POST'})).status,403)
  assert.equal((await post('invalid')).status,400)
  const start=performance.now()
  const snapshot=await (await post('snapshot')).json()
  assert.ok(!snapshot.error, snapshot.error)
  assert.ok(snapshot.martTime && snapshot.quality && snapshot.run && snapshot.volume)
  assert.equal(Object.hasOwn(snapshot,'password'),false)
  assert.doesNotMatch(JSON.stringify(snapshot),/thread_id|turn_id|\\\\Users\\\\|local-user.dpapi/i)
  const current=await (await post('status')).json()
  assert.ok(!('run' in current)&&Array.isArray(current.incident)&&!current.error)
  console.log('PASS REST access, read-only snapshot and status', {ms:Math.round(performance.now()-start),runs:snapshot.run.length,manager:current.manager.running})
  browser=await chromium.launch({channel:'chrome',headless:true})
  for(const [width,height] of [[1440,1024],[390,844]]){
    const context=await browser.newContext({viewport:{width,height},acceptDownloads:true})
    const p=await context.newPage()
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,130))})
    let last,controls=0,refreshes=0,simulated=false,live=0
    // Drive the real 60-second callback without waiting or mutating the OS clock.
    await p.addInitScript(()=>{
      const native=window.setInterval.bind(window)
      window.setInterval=(fn,n,...rest)=>{
        if(n===60000)window.testTick=fn
        return native(fn,n,...rest)
      }
    })
    await p.route('**/api/*',async route=>{
      const key=route.request().url().split('/').at(-1)
      if(['pause','resume'].includes(key)){
        controls++;return route.fulfill({json:{paused:key==='pause'}})
      }
      if(key==='status')live++
      if(key==='refresh'){
        refreshes++
        if(simulated) return route.fulfill({json:{...last,stale:true,volume:[],quality:[],incident:[],source:[],daily_storage:[],daily_resource:[],run:[],resource:[]}})
        const result=await route.fetch()
        last=await result.json()
        return route.fulfill({json:last})
      }
      return route.continue()
    })
    await p.goto(base)
    await p.locator('h2').first().waitFor({timeout:25000})
    assert.equal(last.stale,false)
    await p.evaluate(()=>document.fonts.ready)
    assert.ok(await p.evaluate(()=>document.fonts.check('14px Pretendard')))
    const click=(name)=>p.getByRole('button',{name,exact:true}).first().click()
    const shot=async name=>{
       await p.waitForTimeout(280)
       const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
       assert.ok(overflow<=1,'page overflow '+overflow)
       await p.screenshot({path:resolve(dir,name+'-'+width+'.png'),fullPage:true})
    }
    const today=new Date(last.now+32400000).toISOString().slice(0,10)
    const vol=last.volume.find(r=>r[0]===today)
    if(vol)assert.ok((await p.locator('main').innerText()).includes(vol[2].toLocaleString('ko-KR')))
    await shot('overview')
    await p.evaluate(()=>window.testTick())
    await p.waitForTimeout(650)
    assert.equal(live,1)
    assert.equal(refreshes,1)
    const trace=p.getByTestId('trace-status')
    await trace.waitFor()
    console.log('Trace from Manager:',current.manager.trace_activity??'legacy', 'time available:',!!current.manager.trace_observed_at_ms)
    if(current.manager.trace_activity==='confirmed'){
      assert.match(await trace.innerText(),/기록 확인/)
      assert.doesNotMatch(await trace.innerText(),/마지막 기록 확인/)
      assert.match(await trace.locator('time').innerText(),/^\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/)
    }
    await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});window.testTick();delete document.hidden})
    await p.waitForTimeout(100)
    assert.equal(live,1)
    if(width>760){
      const g=p.locator('[role=img] svg').first()
      if(await g.count()){
        const bounds=await g.boundingBox()
        await p.mouse.move(bounds.x+bounds.width*.91,bounds.y+48)
        await p.waitForTimeout(260)
        assert.ok((await p.locator('body').innerText()).includes(today),'chart tooltip date')
        await p.mouse.move(0,0)
      }
    }
    await click('최근 30일')
    await p.locator('button').filter({hasText:'신규 데이터'}).first().click()
    await click('최근 7일')
    if(width>760&&last.manager.running&&last.manager.paused===false){
       await click('수집 일시정지');await click('취소');assert.equal(controls,0)
       await click('수집 일시정지');await click('일시정지')
       await click('수집 재개');await click('재개')
       await p.waitForTimeout(5200);assert.equal(controls,2)
    }
    await click('성능 분석')
    await p.getByText('회당 작업량',{exact:false}).first().waitFor()
    await shot('performance')
    await p.getByLabel('성능 기준일').selectOption({index:1})
    await click('장애 추적');await shot('incidents')
    if(await p.locator('ol li').count()){
        const choices=p.locator('section button').filter({hasText:/^확인 필요/})
        await choices.first().click()
        await p.locator('section button').filter({hasText:/^전체\s*[0-9]/}).first().click()
    }
    await click('실행 목록');await shot('runs')
    if(last.run.length){
       await click('행 상세');await click('닫기')
       if(last.run.length>15&&await p.getByLabel('다음 페이지').isEnabled())await click('다음 페이지')
       const dl=p.waitForEvent('download')
       await click('CSV 다운로드')
       const text=await readFile(await (await dl).path(),'utf8')
       assert.ok(text.includes('실행 시각')&&text.includes('처리시간'))
       await p.locator('input[type=search]').fill('no-match-data')
       assert.equal(await p.locator('tbody tr').count(),0)
    }
    for(const label of ['품질 검사','자원 측정','장애 이력'])await click(label)
    await click('수집 현황')
    let state
    await p.route('**/api/status',r=>r.fulfill({json:{manager:state,incident:[],source:[]}}))
    for(const [activity,gate,label] of [
      ['waiting','requires_launch_checks','기록 확인 대기'],
      ['confirmed','manual_stop','새 실행 중지'],
      ['desktop_closed','requires_launch_checks','앱 미실행'],
      ['unlinked','requires_launch_checks','전용 실행 미확인'],
      ['unconfirmed','guard_blocked','새 실행 차단'],
      ['unconfirmed','not_configured','미설정'],
      [undefined,'requires_launch_checks','확인 불가']
    ]){
       state={running:true,paused:true,normal_waits:2,delayed_waits:0,trace_activity:activity,new_trace_gate:gate,
              trace_observed_at_ms:activity==='confirmed'?last.now:undefined}
       await p.evaluate(()=>window.testTick())
       await trace.getByText(label,{exact:true}).waitFor({timeout:3500})
       await p.getByText('자동 대기 2건',{exact:true}).waitFor({timeout:3500})
       await p.getByText('장기 대기 0건',{exact:true}).waitFor({timeout:3500})
       const text=await trace.innerText()
       assert.doesNotMatch(text,/마지막 기록 확인/)
       assert.equal(await trace.locator('time').count(),activity==='confirmed'?1:0)
       if(activity==='confirmed'){
         const expected=new Date(last.now+32400000).toISOString().slice(5,19).replace('-','/').replace('T',' ')
         assert.equal(await trace.locator('time').innerText(),expected)
       }
       assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1)
       if(activity==='confirmed'){
         await trace.getByText('기록 확인',{exact:true}).waitFor({timeout:1500})
         await trace.screenshot({path:resolve(dir,'trace-'+width+'.png')})
       }
    }
    simulated=true
    await click('새로고침')
    await p.getByText(/마트 갱신 실패/).waitFor()
    assert.equal(refreshes,2)
    await p.route('**/api/refresh',r=>r.fulfill({json:{error:'db_offline',manager:{running:true}}}))
    await click('새로고침')
    await p.getByText(/PostgreSQL 연결 또는 조회 실패/).waitFor()
    assert.ok(await p.locator('h2').count())
    assert.deepEqual(errors,[])
    console.log('PASS',width,'four pages, period toggles, empty, stale, CSV, per-row details, controls mocked',controls)
    await context.close()
  }
}finally{
  if(browser)await browser.close()
  if(child.exitCode===null)child.kill()
}
