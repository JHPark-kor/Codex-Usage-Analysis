import {useState} from 'react'
import {ArrowUpRight,ChevronRight,CircleAlert,Database,HardDrive,Layers3,MessageSquare,Clock3} from 'lucide-react'
import {Chart} from './Chart'
import {urgent as needsAction,bytes,day,dayMs,fmt,pct,quality,qualityLabels,qualityStates,short,stats,time,stages,workload,reason,type Data,type Run,type Issue} from './data'
import s from './ui.module.css'

export type Shared={d:Data,days:string[],runs:Run[],issues:Issue[],go:(page:number,tab?:number)=>void}
export function Label({text}:{text:string}){
 const tone=['실행 중','해결','연결됨','검사 완료','신규 수집','기록 확인'].includes(text)?s.ok:
   ['격리','실패','확인 필요','연결 실패','결측','새 실행 차단'].includes(text)?s.bad:['부분 검사','일시정지','복구 중','일부 복구','대기','기록 확인 대기','확인 불가','전용 실행 미확인','새 실행 중지'].includes(text)?s.wait:''
 return <span className={s.badge+' '+tone}>{text}</span>
}
function TraceStatus({manager:m}:{manager:Data['manager']}){
 const gate=m.new_trace_gate
 const state=m.running?m.trace_activity:undefined
 const stamp=m.running?m.trace_observed_at_ms:undefined
 const text=gate==='not_configured'?'미설정':
   state==='confirmed'&&stamp?'기록 확인':state==='waiting'?'기록 확인 대기':
   state==='desktop_closed'?'앱 미실행':state==='unlinked'?'전용 실행 미확인':'확인 불가'
 const note=text==='기록 확인'?'이번 전용 실행에서 Trace 파일에 데이터가 추가된 것을 확인했습니다. DB 적재 여부는 별도입니다.':
   text==='기록 확인 대기'?'전용 앱 실행 후 아직 새 기록을 확인하지 못했습니다.':
   text==='전용 실행 미확인'?'실행 중인 앱과 전용 실행 기록이 일치하지 않습니다. 일반 아이콘으로 열었을 수 있습니다.':
   text==='확인 불가'?'Manager 또는 파일 감지 상태를 확인할 수 없습니다.':''
 return <span className={s.traceStatus} data-testid="trace-status" title={note}>Trace <Label text={text}/>
  {stamp!=null&&<small><time dateTime={new Date(stamp).toISOString()} aria-label={'마지막 기록 확인 '+time(stamp)}>{time(stamp)}</time></small>}
  {gate==='guard_blocked'&&<Label text="새 실행 차단"/>}
  {gate==='manual_stop'&&<Label text="새 실행 중지"/>}
 </span>
}
function Link({children,onClick}:{children:string,onClick:()=>void}){
 return <button className={s.link} onClick={onClick}>{children}<ChevronRight size={15}/></button>
}
export function Overview({d,days,issues,go}:Shared){
 const [metric,choose]=useState(1)
 const today=days.at(-1)!
 const last=d.quality.filter(q=>q[1]!=='not_checked').at(-1)
 const urgent=issues.filter(needsAction)
 const metrics=['수집 작업','수집 이벤트','신규 데이터']
 const get=(date:string,i:number)=>d.volume.find(v=>v[0]===date)?.[i+1] as number|null|undefined
 const status=d.manager.paused?'일시정지':d.manager.running?'실행 중':'미확인'
 const qdays=Array.from({length:days.length},(_,i)=>day((last?Date.parse(last[0]):d.now)-(days.length-1-i)*dayMs))
 return <>
 {urgent.length>0&&<button className={s.alert} onClick={()=>go(2)}><CircleAlert size={17}/><b>확인 필요 {urgent.length}건</b><span>{reason(urgent[0].code)}</span><ChevronRight size={17}/></button>}
 <section className={s.block}>
  <div className={s.between}><h2>오늘 수집량 <small>{short(today)}</small></h2><Link onClick={()=>go(3)}>실행 목록</Link></div>
  <div className={s.kpis}>
  {metrics.map((m,i)=>{
    const Icon=[MessageSquare,Layers3,Database][i]
    const v=get(today,i),y=get(days.at(-2)!,i)
    return <button key={m} aria-pressed={metric===i} onClick={()=>choose(i)}>
      <span><Icon size={16}/>{m}</span>
      <strong>{i===2?bytes(v):fmt(v)}{i<2&&v!=null&&<small>건</small>}</strong>
      <small>{v==null||y==null?'전일 비교 불가':'전일 전체 대비 '+(v>y?'+':'')+(i===2?bytes(v-y):fmt(v-y)+'건')}</small></button>
  })}
  <div><span><Clock3 size={16}/>마지막 수집 성공</span><strong>{time(d.manager.last_success_ms,false)}</strong>
    <small>{d.manager.last_success_ms?short(day(d.manager.last_success_ms))+' · ':''}{status}</small></div>
  </div>
  <div className={s.between}><h3>{metrics[metric]} 추이</h3><span className={s.caption}>{days.length}일 · {metric===2?'측정된 용량':'건수'}</span></div>
  <Chart days={days} values={days.map(date=>get(date,metric)??null)} bar={metric!==2} format={metric===2?bytes:v=>fmt(v)+'건'} label={metrics[metric]}/>
  <p className={s.note}>오늘은 마지막 갱신 시각까지의 누적값입니다. 기록이 없는 구간은 비워 둡니다.</p>
 </section>
 <section className={s.block}>
   <div className={s.between}><h2>데이터 품질</h2><Link onClick={()=>go(3,1)}>항목별 내역</Link></div>
   <div className={s.caption}>{last?<>{last[0]} 발생 데이터 <Label text={qualityStates[last[1]]}/></>:'검사 기록 없음'}</div>
   <div className={s.scroll}><table className={s.quality}><thead><tr><th>항목</th><th>전체 건수</th><th>오류 발생</th><th>오류율</th><th>미해결</th><th>최근 {days.length}일</th></tr></thead>
   <tbody>{qualityLabels.map((name,i)=>{
      const x=quality(d,qdays.at(-1)!,i)
      return <tr key={name}><td>{name}</td><td>{fmt(x.n)}</td><td>{fmt(x.bad)}</td>
        <td>{pct(x.rate)}</td><td className={x.open?s.red:''}>{fmt(x.open)}</td>
        <td><div className={s.spark}><Chart days={qdays} values={qdays.map(d0=>quality(d,d0,i).rate)} format={pct} label={name} mini/></div></td></tr>
   })}</tbody></table></div>
   <p className={s.note}>추이는 발생일별 오류율입니다. 미해결은 해당 발생일의 남은 오류입니다.
   {d.quality.some(q=>q[9]&&qdays.includes(q[0]))&&' 이전 검사 이력은 최초 집계 기준을 포함합니다.'}</p>
 </section>
 <div className={s.statusRow}><span>Manager <Label text={status}/></span><span>PostgreSQL <Label text={d.error?'연결 실패':'연결됨'}/></span>
 <TraceStatus manager={d.manager}/>
 {d.manager.running&&d.manager.normal_waits!=null&&<span>자동 대기 {d.manager.normal_waits}건</span>}
 {d.manager.running&&d.manager.delayed_waits!=null&&<span>장기 대기 {d.manager.delayed_waits}건</span>}
 <button onClick={()=>go(1)}>시스템 자원<ArrowUpRight size={15}/></button></div>
 </>
}

function Resources({d,days,go}:Shared){
 const date=d.daily_resource.at(-1)?.[0]
 const pair=['Manager','Collector'].map(n=>d.daily_resource.find(r=>r[1]===n&&r[0]===date))
 const disk=d.daily_storage.at(-1),find=(dt:string)=>d.daily_storage.find(r=>r[0]===dt)
 const free=d.manager.free??disk?.[5],cap=d.manager.capacity,limit=d.manager.warning
 const old=find(day(d.now-7*dayMs))?.[5]
 const slope=free!=null&&old!=null&&d.manager.free!=null?(old-free)/7:null
 const remaining=free!=null&&limit!=null&&free<=limit?'경고선 도달':free!=null&&limit!=null&&slope!=null&&slope>0?fmt(Math.ceil((free-limit)/slope))+'일':'예측 보류'
 const usage=(dt:string,i:number)=>{const r=find(dt);if(!r)return null
    return i<3?r[2+i] as number|null:r[2]!=null&&r[3]!=null&&r[4]!=null?r[2]+r[3]+r[4]:null}
 return <>
 <section className={s.block}><div className={s.between}><h2>시스템 자원 <small>{date}</small></h2><Link onClick={()=>go(3,2)}>측정 기록</Link></div>
 <div className={s.scroll}><table><thead><tr><th>측정 항목</th><th>Manager</th><th>Collector</th></tr></thead><tbody>
 {['평균 CPU 사용률','평균 메모리','최대 메모리'].map((n,i)=><tr key={n}><td>{n}</td>{pair.map((r,j)=>
   <td key={j}>{!r?'—':i===0?pct(r[2]!=null&&r[3]?r[2]/r[3]/10/d.cores:null):bytes(i===1?r[4]:r[5])}</td>)}</tr>)}
 </tbody></table></div>
 <p className={s.note}>Manager는 시점별 메모리, Collector는 각 실행의 최대 메모리를 사용합니다.</p></section>
 <section className={s.block}><div className={s.between}><h2>저장 공간</h2><span className={s.caption}>최근 측정 {time(disk?.[1])}</span></div>
 <div className={s.scroll}><table><thead><tr><th>저장 위치</th><th>최근 용량</th><th>전일 대비</th><th>최근 {days.length}일</th></tr></thead>
 <tbody>{['데이터베이스','Trace 원본','백업','전체'].map((label,i)=>{
    const v=disk?usage(disk[0],i):null,y=disk?usage(day(disk[1]-dayMs),i):null
    return <tr key={label}><td>{label}</td><td>{bytes(v)}</td><td>{v!=null&&y!=null?(v>y?'+':'')+bytes(v-y):'—'}</td>
    <td><div className={s.spark}><Chart days={days} values={days.map(dt=>usage(dt,i))} format={bytes} label={label} mini/></div></td></tr>
 })}</tbody></table></div>
 <div className={s.forecast}><h3><HardDrive size={17}/> 디스크 사용 전망</h3>
 <div>{['여유 공간','하루 평균 감소량','경고선까지'].map((v,i)=><span key={v}>{v}<b>{[bytes(free),bytes(slope),remaining][i]}</b></span>)}</div>
 {cap!=null&&free!=null&&<progress value={cap-free} max={cap}/>}
 <p className={s.note}>드라이브 전체 기준 · 경고선 {bytes(limit)} · 7일 전 기록이 없거나 여유 공간이 줄지 않으면 예측을 보류합니다.</p></div>
 </section></>
}

export function Performance(props:Shared){
 const {days,runs,go}=props
 const [date,setDate]=useState(''),current=days.includes(date)?date:days.at(-1)!
 const filtered=runs.filter(r=>r.eligible)
 const grouped=days.map(dt=>filtered.filter(r=>r.day===dt))
 return <>
 <section className={s.block}><div className={s.between}><h2>수집 처리시간 <small>ms</small></h2>
 <select aria-label="성능 기준일" value={current} onChange={e=>setDate(e.target.value)}>{[...days].reverse().map(dt=><option key={dt}>{dt}</option>)}</select></div>
 <div className={s.scroll}><table><thead><tr>{['수집 단계','전체 건수','평균','중앙값','표준편차','P95','최근 '+days.length+'일'].map(x=><th key={x}>{x}</th>)}</tr></thead>
 <tbody>{stages.map((name,i)=>{
    const a=grouped.map(rs=>stats(rs.map(r=>r.stage[i]))),x=a[days.indexOf(current)]
    return <tr key={name}><td>{name}</td><td>{fmt(x.n)}</td>{[x.mean,x.median,x.sd,x.p95].map((v,j)=><td key={j}>{fmt(v,2)}</td>)}
    <td><div className={s.spark}><Chart days={days} values={a.map(y=>y.median)} format={v=>fmt(v,2)+' ms'} label={name} mini/></div></td></tr>
 })}</tbody></table></div><p className={s.note}>변경 파일에서 새 이벤트를 정상 적재한 실행만 포함합니다. 생략한 단계는 제외하고 추이는 일별 중앙값으로 표시합니다.</p></section>
 <section className={s.block}><div className={s.between}><h2>회당 작업량 <small>{short(current)}</small></h2><Link onClick={()=>go(3)}>실행 목록</Link></div>
 <div className={s.scroll}><table><thead><tr><th>측정 항목</th><th>평균</th><th>중앙값</th><th>최근 {days.length}일</th></tr></thead>
 <tbody>{workload.map((label,i)=>{
   const a=grouped.map(rs=>stats(rs.map(r=>[r.amount,r.files,r.added,r.recheck][i]))),x=a[days.indexOf(current)]
   const f=(v:number|null)=>i===0||i===3?bytes(v):fmt(v,1)
   return <tr key={label}><td>{label}</td><td>{f(x.mean)}</td><td>{f(x.median)}</td>
     <td><div className={s.spark}><Chart days={days} values={a.map(y=>y.median)} format={f} label={label} mini/></div></td></tr>
 })}</tbody></table></div></section><Resources {...props}/></>
}
