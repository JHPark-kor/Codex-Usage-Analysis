import {invoke,isTauri} from '@tauri-apps/api/core'

type V = number|null
export type Manager = {normal_waits?:number,delayed_waits?:number,paused?:boolean,running?:boolean,observed_at_ms?:number,last_success_ms?:number,unacknowledged?:number,
   warning?:number,free?:number,capacity?:number,error?:string,new_trace_gate?:string,
   trace_activity?:'confirmed'|'waiting'|'desktop_closed'|'unlinked'|'unconfirmed',trace_observed_at_ms?:number}
export type Reading=[string,string,V,V,V,V]
export type Quality=[string,string,string|null,string|null,V,V,V,V,V,boolean|null]
export type TraceEvent=[number,number,string,string,string,boolean]
type Source=[string,string,string,number,number,number,V,string]
export type Data = {
  now:number;martTime:number;manager:Manager;cores:number;stale?:boolean;error?:string;
  volume:[string,V,V,V][];quality:Quality[];daily_resource:Reading[];daily_storage:[string,number,V,V,V,V][];
  resource:[number,number,V,V,V,V,V,V,V][];incident:TraceEvent[];source:Source[];
  run:[number,V,V,V,V,V,string|null,V,boolean|null,...V[]][]
}
export async function api<T=Data>(action:'status'|'snapshot'|'refresh'|'pause'|'resume'):Promise<T>{
  if(import.meta.env.MODE==='demo')return (await import('./demo')).demoRequest(action) as T
  if(isTauri())return invoke('dashboard',{action})
  const r=await fetch('/api/'+action,{method:'POST',headers:{'x-codex-dashboard':'1'},signal:AbortSignal.timeout(60000)})
  if(!r.ok) throw Error('local_api')
  return r.json()
}
export const dayMs=86400000
const iso=(ms:number)=>new Date(ms+9*3600000).toISOString()
export const day=(ms:number)=>iso(ms).slice(0,10)
export const time=(ms?:V,full=true)=>ms?iso(ms).slice(full?5:11,19).replace('T',' ').replace('-','/'):'—'
export const short=(s:string)=>s.slice(5).replace('-','/')
export const fmt=(v?:V,n=0)=>v==null||!Number.isFinite(v)?'—':v.toLocaleString('ko-KR',{maximumFractionDigits:n})
export const bytes=(v?:V)=>v==null?'—':Math.abs(v)>=1e9?fmt(v/1e9,2)+' GB':Math.abs(v)>=1e6?fmt(v/1e6,2)+' MB':Math.abs(v)>=1e3?fmt(v/1e3,1)+' KB':v+' B'
export const pct=(v?:V)=>v==null?'—':fmt(v,3)+'%'
export const rate=(bad?:V,n?:V)=>n&&bad!=null?100*bad/n:null
export const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0)
export const stages=['전체','1. 탐색','2. 무결성 검증','3. 추출·변환','4. 적재','5. 검증·커밋']
export const workload=['신규 데이터 용량','수집 파일 수','수집 이벤트 수','검증 데이터 용량']
export const qualityLabels=['행 누락','필수값 누락','중복 저장','잘못된 값','기록 간 불일치']
export const qualityType=(r?:string|null)=>{
  if(!r)return -1
  if(r==='row_missing')return 0
  if(r.startsWith('missing_'))return 1
  if(r==='logical_duplicate')return 2
  if(r.startsWith('valid_'))return 3
  return /^(turn_sum|turn_response_sum|response_match|tool_delivery_order|source_time_mismatch|first_token_duration|input_positions|attempt_input_link|duration_matches|tool_positions|time_order)(_|$)/.test(r)?4:-1
}
export const qualityStates:Record<string,string>={not_checked:'미검사',checked:'검사 완료',partial:'부분 검사',no_data:'기록 없음'}
export function quality(data:Data,d:string,i:number){
  const list=data.quality.filter(q=>q[0]===d&&q[1]!=='not_checked'&&qualityType(q[3])===i)
  const add=(k:4|5|6|7|8)=>list.length?sum(list.map(q=>q[k]??0)):null
  return {n:add(4),bad:add(5),open:add(8),rate:rate(add(5),add(4)),held:add(6),unknown:add(7)}
}
export function stats(list:V[]){
  const a=list.filter((v):v is number=>v!=null).sort((x,y)=>x-y),n=a.length
  const quant=(p:number)=>{const j=p*(n-1);return n?a[Math.floor(j)]+(j%1)*(a[Math.ceil(j)]-a[Math.floor(j)]):null}
  const mean=n?sum(a)/n:null
  return {n,mean,median:quant(.5),sd:n>1?Math.sqrt(sum(a.map(v=>(v-mean!)**2))/(n-1)):null,p95:quant(.95)}
}
export function runs(d:Data){
  return d.run.map(a=>{
    const [observed,events,files,pending,failed,held,mode,commit,partial,added,sb,tb,recheck,sf,tf]=a
    const at=commit??observed
    return {at,day:day(at),events,files,added,pending,failed,held,
      amount:sb!=null&&tb!=null?sb+tb:null,recheck,elapsed:a[22],peak:a[23],
      cpu:a[21]!=null&&a[22]&&d.cores?a[21]/(a[22]*1000*d.cores)*100:null,
      stage:Array.from({length:6},(_,i)=>{const val=a[15+i] as V;return val==null?null:val/1000}),
      mode:mode==='changes'?'변경 파일':mode==='full'?'전체 탐색':mode==='hint'?'경로 지정':'미측정',
      source:sf&&tf?'기본 로그 + Trace':tf?'Trace':sf?'기본 로그':'미측정',
      status:failed?'실패':held?'격리':pending?'대기':partial?'부분 측정':events?'신규 수집':events===0?'신규 없음':'미확인',
      eligible:mode==='changes'&&commit!=null&&(added??0)>0&&pending===0&&failed===0&&held===0&&partial===false&&a[15]!=null}
  })
}
export type Run=ReturnType<typeof runs>[number]
export const reasons:Record<string,string>={
 db_offline:'데이터베이스 연결 실패',db_merge:'데이터베이스 적재 실패',collector_busy:'다른 수집 작업 실행 중',
 unknown_producer:'새 작업 유형 확인 필요',producer_classified:'작업 유형 확인 완료',invalid_compression:'압축 원본 해제 실패',parent_delayed:'Trace와 기본 로그 연결 장기 대기',source_delayed:'원본 기록 장기 대기',wait_complete:'대기 해소',wait_transferred:'원본 오류로 전환',source_missing:'미처리 원본 경로 확인 필요',
 session_pending:'기본 로그와의 연결 대기',worker_exit:'수집기 비정상 종료',worker_lost:'수집기 응답 중단',
 watch_interrupted:'파일 변경 감지 중단',watch_recovered:'파일 변경 감지 복구',source_io:'파일 접근 오류',
 timeout:'수집 제한 시간 초과',session_nul_only:'내용이 없는 세션 파일',disk_critical:'디스크 공간 부족',
 disk_warning:'디스크 용량 경고',source_changed:'기존 원본 변경',collecting:'수집 재개',
 recovered:'복구 완료',partial_recovery:'수집 재개 후 일부 기록 보류',sync_ok:'다음 수집 완료',
 event_integrity:'저장 순서 확인 필요',duplicate_files:'중복 파일 감지',audit_failed:'품질 검사 실패',
 audit_completed:'품질 검사 완료',source_decode:'원본 해석 실패',source_loss:'원본 손실',
 adapter_unavailable:'버전 점검 응답 없음',probe_ok:'호환성 확인 완료',update_resume:'업데이트 후 수집 재개',update_complete:'업데이트 후 복구 완료',
 audit_rechecked:'누락 재검사 완료',missing_remains:'미복구 기록 확인 필요',recheck_failed:'누락 재검사 실패',quality_refresh_failed:'품질 집계 갱신 실패',
 db_recovered:'데이터베이스 연결 복구',compatibility:'버전 호환성 확인 필요',version_changed:'버전 변경 감지'
}
export const reason=(code:string)=>reasons[code]??'원인 확인 필요'
export type Issue={ref:string;at:number;component:string;type:string;code:string;status:string;events:TraceEvent[];resume?:number;done?:V;attempts?:number}
export const active=(c:Issue)=>!['해결','결측'].includes(c.status)
export const urgent=(c:Issue)=>['격리','확인 필요'].includes(c.status)
export function incidents(d:Data){
  const groups=new Map<number,TraceEvent[]>()
  for(const e of d.incident){if(!groups.has(e[0]))groups.set(e[0],[]);groups.get(e[0])!.push(e)}
  const list:Issue[]=[]
  for(const events of groups.values()){
    const [,at,kind,,code]=events[0],last=events.at(-1)!
    const component=code.startsWith('db_')?'PostgreSQL':kind==='disk'?'Disk':['collection','collection_wait'].includes(kind)?'Collector':kind==='trace'?'Trace':'Manager'
    const done=events.find(e=>e[3]==='resolved'||(kind!=='collection'&&['completed','running'].includes(e[3])))?.[1]
    const status=done?'해결':events.some(e=>e[3]==='partial')?'일부 복구':['retrying','resumed'].includes(last[3])?'복구 중':'확인 필요'
    list.push({ref:'장애 '+events[0][0],at,code,component,status,events,done,resume:events.find(e=>e[3]==='resumed')?.[1],
      type:component==='Disk'?'컴퓨터 환경':['quality','quality_repair'].includes(kind)?'품질 검사':['source_changed','duplicate_files','event_integrity','session_pending','parent_delayed','source_delayed'].includes(code)?'데이터':'시스템'})
  }
  let ordinal=0
  for(const [src,code,state,attempts,at,seen,done,outcome] of d.source){
    if(outcome==='confirmed_missing')continue
    const status=state==='resolved'?'해결':state==='retrying'?'복구 중':state==='quarantined'?'격리':'확인 필요'
    const events:TraceEvent[]=[[0,at,'source','failed',code,false]]
    if((done??seen)>at)events.push([0,done??seen,'source',done?'resolved':state,outcome||code,false])
    list.push({ref:'원본 '+(++ordinal),at,code,component:'Collector',status,events,done,attempts,type:src==='trace'?'Trace 원본':'기본 로그 원본'})
  }
  return list.sort((a,b)=>Number(urgent(b))-Number(urgent(a))||Number(active(b))-Number(active(a))||b.at-a.at)
}
export function csv(rows:(string|number)[][]){
  const cell=(x:string|number)=>'"'+String(x).replace(/^[\t\r\n ]*[=+@-]/,m=>"'"+m).replaceAll('"','""')+'"'
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
  a.download='codex-usage-'+day(Date.now())+'.csv'
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
