import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Activity,ChartNoAxesCombined,List,ShieldAlert,RefreshCw,Pause,Play,CalendarDays,ChevronRight,PanelLeft} from 'lucide-react'
import {urgent,api,day,dayMs,incidents,runs,time,type Data,type Manager} from './data'
import {Overview,Performance} from './Overview'
import {Records,Incidents} from './Lists'
import s from './ui.module.css'
import mark from '../mark.svg'

const sections=['수집 현황','성능 분석','장애 추적','실행 목록']
const icons=[ChartNoAxesCombined,Activity,ShieldAlert,List]
function App(){
 const [page,pageTo]=useState(0),[tab,setTab]=useState(0),[range,setRange]=useState(7)
 const [collapsed,toggle]=useState(false),[data,store]=useState<Data>(),[error,warn]=useState(''),[busy,wait]=useState(false)
 const [confirm,ask]=useState(false),[msg,say]=useState('')
 const loading=useRef(false)
 const load=useCallback(async(live=false)=>{
   if(loading.current)return
   loading.current=true
   if(!live)wait(true)
   try{
     const v=await api(live?'status':'refresh')
     if(v.error){
       warn('PostgreSQL 연결 또는 조회 실패 · 마지막으로 확인한 값을 유지합니다.')
       store(old=>old?{...old,manager:v.manager,error:v.error}:old)
     }else{
       store(old=>live&&old?{...old,incident:v.incident,source:v.source,quality:v.quality??old.quality,manager:v.manager,error:undefined}:v)
       if(!live)warn('')
       else warn(old=>old?'연결을 다시 확인했습니다. 집계값은 새로고침 후에 갱신됩니다.':'')
     }
   }catch{
     store(old=>old?{...old,manager:{error:'unavailable'}}:old)
     warn('로컬 서비스에 연결할 수 없습니다. 연결 상태를 확인한 뒤 다시 시도하세요.')
   }
   finally{loading.current=false;wait(false)}
 },[])
 useEffect(()=>{void load()},[load])
 useEffect(()=>{
   if(!data)return
   const id=window.setInterval(()=>{if(!document.hidden)void load(true)},60000)
   return ()=>clearInterval(id)
 },[load,!!data])
 const m=data?.manager
 async function change(){
   ask(false)
   if(loading.current||!m?.running)return
   wait(true); loading.current=true
   try{
     const a=await api<Manager>(m.paused?'resume':'pause')
     if(a.paused===m.paused||a.paused==null)throw Error()
     store(old=>old?{...old,manager:{...old.manager,paused:a.paused}}:old)
     say(a.paused?'데이터 수집을 일시정지했습니다.':'수집 재개를 요청했습니다.')
   }catch{say('요청을 처리하지 못했습니다. Manager 상태를 확인하세요.')}
   finally{wait(false);loading.current=false;window.setTimeout(()=>say(''),5000)}
 }
 const all=useMemo(()=>data?runs(data):[],[data?.run])
 const issues=useMemo(()=>data?incidents(data):[],[data?.incident,data?.source])
 const days=Array.from({length:range},(_,i)=>day((data?.now??Date.now())-(range-i-1)*dayMs))
 const go=(n:number,t=0)=>{setTab(t);pageTo(n);window.scrollTo(0,0)}
 const shared=data?{d:data,runs:all,days,go,issues}:null
 const state=m?.paused?'일시정지':m?.running?'실행 중':'상태 미확인'
 const open=issues.filter(urgent).length
 return <div className={s.frame+' '+(collapsed?s.collapsed:'')}>
 <aside>
  <div className={s.brand}><img src={mark} alt=""/><b>Codex Usage</b></div>
  <small className={s.group}>모니터링</small>
  <nav>{sections.map((name,i)=>{const Icon=icons[i];return <button key={name} title={name} aria-label={name} aria-current={page===i?'page':undefined} onClick={()=>go(i)}>
    <Icon size={18} strokeWidth={1.8}/><span>{name}</span>{i===2&&open>0&&<b>{open}</b>}</button>})}</nav>
  <div className={s.sideFoot}>
    <div><i className={m?.running&&!m.paused?s.green:''}/>Manager <span>{state}</span></div>
    <button title={m?.paused?'수집 재개':'수집 일시정지'} disabled={!m?.running||busy} onClick={()=>ask(true)}>
      {m?.paused?<Play size={15}/>:<Pause size={15}/>}<span>{m?.paused?'수집 재개':'수집 일시정지'}</span></button>
  </div>
 </aside>
 <main>
  <header><div><button aria-label="메뉴 접기" onClick={()=>toggle(!collapsed)}><PanelLeft size={18}/></button>
  <span>Codex Usage{import.meta.env.MODE==='demo'&&<span role="note" title="예시 데이터로 실행 중입니다. 일시정지와 재개는 이 화면에만 적용됩니다."> · 데모</span>}</span><ChevronRight size={14}/><strong>{sections[page]}</strong></div>
  <div><small>{busy?'갱신 중':data?'집계 '+time(data.martTime):'로컬 데이터'}</small>
     <button className={s.secondary} aria-label="새로고침" onClick={()=>load()} disabled={busy}><RefreshCw size={14} className={busy?s.spin:''}/><span>새로고침</span></button></div></header>
  <div className={s.content}>
    <div className={s.title}><h1>{sections[page]}</h1><div className={s.ranges}><CalendarDays size={16}/>
      {[7,30].map(n=><button key={n} aria-pressed={range===n} onClick={()=>setRange(n)}>최근 {n}일</button>)}</div></div>
    {error&&<div role="alert" className={s.alert}>{error}</div>}
    {data?.stale&&<div role="alert" className={s.alert}>마트 갱신 실패 · 마지막 정상 집계 {time(data.martTime)} 기준입니다.</div>}
    {!!m?.unacknowledged&&<div className={s.alert}>아직 DB에 반영되지 않은 운영 이력이 있습니다.</div>}
    {shared?(page===0?<Overview {...shared}/>:page===1?<Performance {...shared}/>:page===2?<Incidents {...shared}/>:<Records key={tab+'-'+range} initial={tab} {...shared}/>)
    :<div className={s.empty}>{busy?'수집 기록을 읽고 있습니다.':<button className={s.secondary} onClick={()=>load()}>다시 시도</button>}</div>}
    <footer>한국 시간 기준 · {import.meta.env.MODE==='demo'?'예시 데이터':'로컬 PostgreSQL'} <span>Codex Usage</span></footer>
  </div>
 </main>
 {confirm&&<dialog className={s.confirm} ref={el=>{if(el&&!el.open)el.showModal()}} onClose={()=>ask(false)}>
   <h2>{m?.paused?'데이터 수집 재개':'데이터 수집 일시정지'}</h2>
   <p>{m?.paused?'마지막 수집 위치부터 남은 기록을 처리합니다.':'DB 적재를 잠시 멈춥니다. 실행 중인 Codex의 Trace 기록은 계속될 수 있습니다.'}</p>
   <div><button className={s.secondary} onClick={()=>ask(false)}>취소</button><button className={s.primary} onClick={change}>{m?.paused?'재개':'일시정지'}</button></div></dialog>}
 {msg&&<div role="status" className={s.toast}>{msg}</div>}
 </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
