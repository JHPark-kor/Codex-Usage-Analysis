import {useMemo,useState} from 'react'
import {ChevronRight,ChevronLeft,Download,Search,Clock3,ShieldCheck} from 'lucide-react'
import {active,urgent,bytes,csv,day,fmt,pct,qualityLabels,qualityStates,qualityType,rate,reason,stages,time,type Issue} from './data'
import {Label,type Shared} from './Overview'
import s from './ui.module.css'
const phases:Record<string,string>={delayed:'장기 대기',checking:'원본 재확인',failed:'오류 발생',retrying:'재시도',resumed:'수집 재개',resolved:'해결',partial:'일부 복구',completed:'처리 완료',running:'동작 중',quarantined:'격리'}
const duration=(at:number,x?:number|null)=>x==null?'—':x-at<60000?fmt((x-at)/1000,1)+'초':fmt((x-at)/60000,1)+'분'
function advice(c:Issue){
 if(c.status==='해결')return '복구가 기록되었습니다. 같은 원인이 반복되는지 확인하세요.'
 if(c.status==='일부 복구')return '수집은 재개됐습니다. 당시 보류된 원본의 복구 완료 여부는 이 기록만으로 확인되지 않습니다.'
 if(c.status==='복구 중')return '자동 복구가 진행 중입니다. 재시도 결과를 확인하세요.'
 if(c.code==='unknown_producer')return '원본을 보존했습니다. 새 작업 유형의 수집 또는 제외 정책을 확인하세요.'
 if(c.component==='PostgreSQL')return '로컬 PostgreSQL이 실행 중인지 확인한 뒤 새로고침하세요.'
 if(c.component==='Disk')return '남은 공간을 확인하고 불필요한 파일을 정리하세요. 수집 원본은 보존하세요.'
 if(c.code==='parent_delayed')return '기본 로그에 해당 작업이 기록됐는지 확인하세요. 연결되면 자동으로 대기가 해제됩니다.'
 if(c.code==='source_delayed')return '원본 파일이 남아 있는지, 기록이 중단됐는지 확인하세요. 대기 시간만으로 결측을 확정하지 않습니다.'
 if(c.status==='격리')return '해당 원본은 별도 관리 중입니다. 다른 수집 기록이 계속 적재되는지 확인하세요.'
 return '실행 목록에서 같은 시각의 처리 결과와 다음 수집의 성공 여부를 확인하세요.'
}
export function Incidents({issues,days,go}:Shared){
 const [filter,set]=useState('전체'),[selected,pick]=useState<Issue>()
 const list=issues.filter(c=>active(c)||day(c.at)>=days[0]||(c.done&&day(c.done)>=days[0]))
 const subsets=[list,list.filter(urgent),list.filter(c=>c.status==='복구 중'),list.filter(c=>c.status==='일부 복구'),list.filter(c=>c.status==='해결')]
 const labels=['전체','확인 필요','복구 중','일부 복구','해결']
 const rows=subsets[labels.indexOf(filter)]
 const c=rows.find(x=>x.ref===selected?.ref&&x.at===selected?.at)??rows[0]
 return <section className={s.block}>
 <div className={s.between}><h2>장애 이력</h2><button className={s.link} onClick={()=>go(3,3)}>전체 내역 <ChevronRight size={15}/></button></div>
 <div className={s.tabs}>{labels.map((k,i)=><button aria-pressed={k===filter} key={k} onClick={()=>set(k)}>{k} <span>{subsets[i].length}</span></button>)}</div>
 {c?<div className={s.split}><div className={s.issueList}>
 {rows.map((v,i)=><button key={i} aria-pressed={v===c} onClick={()=>pick(v)}>
 <div className={s.between}><Label text={v.status}/><small>{time(v.at)}</small></div>
 <b>{reason(v.code)}</b><small>{v.component} · {v.type} · {v.ref}</small></button>)}</div>
 <div className={s.detail}><Label text={c.status}/><h2>{reason(c.code)}</h2><code>{c.code} · {c.ref}</code>
 <dl>{[['발생 위치',c.component],['유형',c.type],['발생 시각',time(c.at)],['재시도 횟수',fmt(c.attempts)],['수집 재개까지',duration(c.at,c.resume)],['해결까지',duration(c.at,c.done)]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
 <p className={s.advice}>{advice(c)}</p>
 <h3><Clock3 size={16}/>처리 과정</h3>
 <ol>{c.events.map((e,i)=><li key={i}><b>{phases[e[3]]??'상태 변경'}</b> <small>{time(e[1])}</small>
 <div>{reason(e[4])==='원인 확인 필요'?e[4]:reason(e[4])}{e[5]?' · 알림 요청':''}</div></li>)}</ol>
 </div></div>:<div className={s.empty}><ShieldCheck size={30}/><b>해당하는 장애 기록이 없습니다.</b></div>}
 {list.length>0&&<div className={s.scroll}><h3>원인별 발생과 복구</h3>
 <table><thead><tr><th>발생 원인</th><th>발생</th><th>해결</th><th>평균 재개 시간</th><th>평균 해결 시간</th></tr></thead>
 <tbody>{[...new Set(list.map(i=>i.code))].map(code=>{
    const cases=list.filter(i=>i.code===code&&day(i.at)>=days[0])
    if(!cases.length)return null
    const avg=(k:'resume'|'done')=>{const a=cases.flatMap(c=>c[k]!=null&&c[k]!>=c.at?[c[k]!-c.at]:[]);return a.length?duration(0,a.reduce((a,b)=>a+b,0)/a.length):'—'}
    return <tr key={code}><td>{reason(code)}{reason(code)==='원인 확인 필요'?' · '+code:''}</td><td>{cases.length}</td><td>{cases.filter(c=>c.status==='해결').length}</td><td>{avg('resume')}</td><td>{avg('done')}</td></tr>
  })}</tbody></table></div>}
 <p className={s.note}>기간 내 발생·해결된 이력과 이전 미해결 건을 포함합니다. 원인별 통계는 기간 중 발생한 기록만 계산합니다. 같은 원인에 대한 원본 오류와 시스템 장애가 각각 기록될 수 있습니다.</p></section>
}
const pages=['수집 실행','품질 검사','자원 측정','장애 이력']
const cols=[
 ['실행 시각','상태','수집 방식','출처','이벤트','신규 용량','처리시간 (ms)'],
 ['발생일','검사 항목','테이블','전체 건수','오류 발생','오류율','미해결','상태'],
 ['측정 시각','메모리','DB','Trace','백업','여유 공간'],
 ['발생 시각','상태','발생 위치','원인','재개까지','해결까지']]
type Entry={cells:string[],kind:string,extra:string[][]}
export function Records({d,days,runs,issues,initial}:{initial:number}&Shared){
 const [tab,setTab]=useState(initial),[filter,setFilter]=useState('전체'),[q,query]=useState(''),[index,move]=useState(0),[expanded,open]=useState<Entry>()
 const [date,selectDate]=useState('')
 const rows=useMemo(()=>{
   const accept=(dt:string)=>date?dt===date:dt>=days[0]
   if(tab===0)return runs.filter(r=>accept(r.day)).reverse().map(r=>({kind:r.status,
   cells:[time(r.at),r.status,r.mode,r.source,fmt(r.added??r.events),bytes(r.amount),fmt(r.stage[0],2)],
   extra:[['대상 파일',fmt(r.files)],['대기',fmt(r.pending)],['실패',fmt(r.failed)],['신규 격리',fmt(r.held)],['검증 용량',bytes(r.recheck)],['성능 집계',r.eligible?'포함':'제외'],['CPU 사용률',pct(r.cpu)],['최대 메모리',bytes(r.peak)],...stages.map((n,i)=>[n+' (ms)',fmt(r.stage[i],3)])]}))
   if(tab===1)return d.quality.filter(x=>accept(x[0])).reverse().map(([dt,status,t,rule,n,bad,h,u,open,legacy])=>{
     const label=qualityLabels[qualityType(rule)]??'미분류'
     return {kind:label,cells:[dt,label,t??'—',fmt(n),fmt(bad),pct(rate(bad,n)),fmt(open),qualityStates[status]],
        extra:[['검사 규칙',rule??'—'],['집계 기준',legacy?'과거 최초 집계 포함':'개별 오류 이력'],['보류',fmt(h)],['미확인',fmt(u)]]}})
   if(tab===2)return d.resource.filter(x=>accept(day(x[0]))).reverse().map(a=>({kind:'Manager',
     cells:[time(a[0]),bytes(a[3]),bytes(a[5]),bytes(a[6]),bytes(a[7]),bytes(a[8])],
     extra:[['측정 대상','Manager'],['프로세스 실행 이후 최대 메모리',bytes(a[4])]]}))
   return issues.filter(c=>accept(day(c.at))).map(c=>({kind:c.status,cells:[time(c.at),c.status,c.component,reason(c.code),duration(c.at,c.resume),duration(c.at,c.done)],
    extra:[['원인 코드',c.code],['재시도',fmt(c.attempts)],['상태 변경',fmt(c.events.length)]]}))
 },[tab,runs,d,days[0],date,issues])
 const shown=rows.filter(r=>(filter==='전체'||r.kind===filter)&&r.cells.join(' ').toLowerCase().includes(q.trim().toLowerCase()))
 const limit=15,last=Math.max(0,Math.ceil(shown.length/limit)-1),page=Math.min(last,index)
 const reset=()=>{move(0);open(undefined)}
 return <section className={s.block}>
 <div className={s.between}><h2>상세 조회 <small>{fmt(shown.length)}건</small></h2>
 <button className={s.secondary} disabled={!shown.length} onClick={()=>csv([cols[tab],...shown.map(r=>r.cells)])}><Download size={15}/> CSV 다운로드</button></div>
 <div className={s.tabs}>{pages.map((v,i)=><button key={v} aria-pressed={i===tab} onClick={()=>{setTab(i);reset();setFilter('전체');query('')}}>{v}</button>)}</div>
 <div className={s.filters}><label><Search size={16}/><input type="search" placeholder="목록 검색" value={q} onChange={e=>{query(e.target.value);reset()}}/></label>
 <select aria-label="조회 날짜" value={date} onChange={e=>{selectDate(e.target.value);reset();setFilter('전체')}}>
 <option value="">날짜 전체</option>{[...days].reverse().map(x=><option key={x}>{x}</option>)}</select>
 <select aria-label="처리 상태 또는 항목" value={filter} onChange={e=>{setFilter(e.target.value);reset()}}>{['전체',...new Set(rows.map(r=>r.kind))].map(t=><option key={t}>{t}</option>)}</select></div>
 <div className={s.scroll}><table className={s.records}><thead><tr>{cols[tab].map(h=><th key={h}>{h}</th>)}<th aria-label="상세"/></tr></thead>
 <tbody>{shown.slice(page*limit,(page+1)*limit).map((r,i)=><tr key={i} onClick={()=>open(r)}>
 {r.cells.map((v,j)=><td key={j}>{j===1&&(tab===0||tab===3)?<Label text={v}/>:v}</td>)}<td><button aria-label="행 상세"><ChevronRight size={16}/></button></td></tr>)}</tbody></table></div>
 {!shown.length&&<div className={s.empty}>조건에 맞는 기록이 없습니다.</div>}
 <div className={s.page}><button aria-label="이전 페이지" onClick={()=>move(page-1)} disabled={!page}><ChevronLeft size={17}/></button>{page+1} / {last+1}
 <button aria-label="다음 페이지" onClick={()=>move(page+1)} disabled={last===page}><ChevronRight size={17}/></button></div>
 {expanded&&<dialog ref={el=>{if(el&&!el.open)el.showModal()}} onClose={()=>open(undefined)}><div className={s.between}><h2>{pages[tab]} 상세</h2>
 <button className={s.secondary} onClick={()=>open(undefined)}>닫기</button></div>
 <dl>{[...cols[tab].map((v,i)=>[v,expanded.cells[i]]),...expanded.extra].map(([k,v],i)=><div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></dialog>}
 </section>
}
