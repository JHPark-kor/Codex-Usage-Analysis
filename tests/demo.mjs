import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {preview} from 'vite'

// Serve the demo build without starting the desktop app or its local web API.
const server = await preview({mode:'demo',logLevel:'error',
  preview:{host:'127.0.0.1',port:0,strictPort:true}})
const base = 'http://127.0.0.1:' + server.httpServer.address().port
let browser
try {
  browser = await chromium.launch({channel:process.env.DASHBOARD_BROWSER || 'msedge',
    headless:true,chromiumSandbox:true,args:['--disable-background-networking']})
  for (const [width,height] of [[1440,1024],[390,844]]) {
    const context = await browser.newContext({viewport:{width,height},serviceWorkers:'block'})
    const violations = []
    await context.route('**/*',route=>{
      const u = new URL(route.request().url())
      if (u.origin !== base || u.pathname.startsWith('/api/')) {
        violations.push(u.pathname)
        return route.abort()
      }
      return route.continue()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror',e=>violations.push(e.message))
    page.on('response',r=>{if(!r.ok()) violations.push(r.status())})
    const click = name => page.getByRole('button',{name,exact:true}).first().click()
    async function check() {
      const text = await page.locator('main').innerText()
      assert.doesNotMatch(text,/NaN|Invalid Date|Infinity|연결할 수 없습니다/)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),
        'horizontal overflow at '+width)
    }
    await page.goto(base)
    await page.getByRole('note').filter({hasText:'데모'}).waitFor()
    await page.getByTestId('trace-status').waitFor()
    await page.getByRole('columnheader',{name:'오류 발생',exact:true}).waitFor()
    await page.getByRole('columnheader',{name:'미해결',exact:true}).waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await click('최근 30일')
    await page.locator('button').filter({hasText:'신규 데이터'}).first().click()
    await page.getByText('신규 데이터 추이',{exact:true}).waitFor()
    await page.locator('button').filter({hasText:'수집 이벤트'}).first().click()
    await click('최근 7일')
    await check()
    if (width>760) {
      const chart=page.locator('[role=img] svg').first()
      const box=await chart.boundingBox()
      assert.ok(box)
      await page.mouse.move(box.x+box.width*.91,box.y+48)
      await page.getByText('2026-10-21',{exact:false}).last().waitFor()
      await page.mouse.move(0,0)
      await click('메뉴 접기')
      await click('메뉴 접기')
      await click('수집 일시정지')
      await click('취소')
      await click('수집 일시정지')
      await click('일시정지')
      await click('새로고침')
      await click('수집 재개')
      await click('재개')
    }
    await click('성능 분석')
    await page.getByLabel('성능 기준일').selectOption({index:1})
    await check()
    await click('장애 추적')
    await page.locator('ol li').first().waitFor()
    for(const status of ['확인 필요','복구 중','일부 복구','해결']){
      await page.getByRole('button',{name:new RegExp('^'+status+'\\s*\\d+$')}).first().click()
      await page.locator('ol li').first().waitFor()
    }
    await check()
    await click('실행 목록')
    await click('행 상세')
    await click('닫기')
    await click('다음 페이지')
    await click('이전 페이지')
    await page.getByLabel('조회 날짜').selectOption({index:1})
    await page.getByLabel('처리 상태 또는 항목').selectOption({label:'대기'})
    assert.equal(await page.locator('tbody tr').count(),2)
    const download=page.waitForEvent('download')
    await click('CSV 다운로드')
    const csv=await readFile(await (await download).path(),'utf8')
    assert.equal(csv.trim().split(/\r?\n/).length,3)
    assert.ok(csv.includes('실행 시각')&&csv.includes('대기'))
    await page.locator('input[type=search]').fill('no-match')
    assert.equal(await page.locator('tbody tr').count(),0)
    await page.getByLabel('조회 날짜').selectOption({index:0})
    await check()
    for(const tab of ['품질 검사','자원 측정','장애 이력']) {
      await click(tab)
      await click('행 상세')
      await click('닫기')
    }
    await click('수집 현황')
    await context.close()
    assert.deepEqual(violations,[])
    console.log('PASS demo',width,'four screens, no external or API requests')
  }
} finally {
  await browser?.close()
  await server.close()
}
