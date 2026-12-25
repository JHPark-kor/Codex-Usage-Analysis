import {day, dayMs, type Data} from './data'

// Deterministic sample data. No connection to the database or the Manager.
const now = Date.parse('2026-10-21T18:42:48+09:00')
const fixture: Data = {
  now, martTime: now, cores: 12,
  manager: {
    running: true, paused: false, last_success_ms: now - 54000,
    trace_activity: 'confirmed', trace_observed_at_ms: now - 57000,
    normal_waits: 2, delayed_waits: 1, free: 182e9, capacity: 512e9, warning: 15e9
  },
  run: [], volume: [], quality: [], resource: [], daily_resource: [], daily_storage: [],
  source: [['session','source_io','retrying',2,now-85000,now-22000,null,'']],
  incident: [
    [8,now-780000,'collection_wait','delayed','parent_delayed',true],
    [9,now-2*dayMs-130000,'collection','failed','source_changed',true],
    [9,now-2*dayMs-92000,'collection','resumed','collecting',false],
    [9,now-2*dayMs-65000,'collection','partial','partial_recovery',true]
  ]
}

for (let i = 0; i < 30; i++) {
  const stamp = now - (29 - i) * dayMs
  const date = day(stamp)
  const count = [32,54,40,66,39,49,69][(i + 5) % 7]
  let total = 0, bytes = 0
  // Uncommitted runs appear in the record list, outside volume and timing totals.
  if (i===29) {
    for (const [delay,pending,failed] of [[810000,1,0],[85000,0,1],[73000,1,0]]) {
      fixture.run.push([stamp-delay,0,1,pending,failed,0,'changes',null,false,0,
        0,0,0,1,0,null,null,null,null,null,null,null,null,null])
    }
  }
  for (let j = 0; j < count; j++) {
    const at = stamp - 54000 - (count - 1 - j) * 405000
    const events = 15 + (j * 73 + (i + 7) * 31) % 105
    const session = events * 1914, trace = events * 2328
    const stages = [4104 + j*38 % 3061, 8900 + i*580 + j*69 % 3570,
      11500 + events*83, 26895 + events*139, 6800 + events*41]
    const duration = stages.reduce((a,b) => a + b, 0)
    fixture.run.push([at,events,2,0,0,0,'changes',at,false,events,session,trace,
      (i+2)*530000 + j*9700,1,1,duration,...stages,7801,duration/1000,71e6])
    total += events
    bytes += session + trace
  }
  fixture.volume.push([date,Math.round(count*.6),total,bytes])
  const rules = ['row_missing','missing_turn','logical_duplicate','valid_id','turn_sum']
  rules.forEach((rule,k) => fixture.quality.push([day(stamp-dayMs),'checked','turns',rule,
    1701+i*103+k*48, k === 1 && i % 2 === 1 ? 1 : 0,0,0,k === 1 && i % 4 === 1 ? 1 : 0,false]))
  fixture.daily_resource.push([date,'Manager',900000,500000,8472800,9131002],
    [date,'Collector',170000,175000,74058000,81642000])
  const db = 623e6+i*5e6, trace = 432e6+i*12e6, free = 182e9+(29-i)*1e9
  fixture.daily_storage.push([date,stamp,db,trace,540e6,free])
  fixture.resource.push([stamp,1,900000,8472800,9131002,db,trace,540e6,free])
}
fixture.run.sort((a,b)=>a[0]-b[0])
for (const [i,code] of ['db_offline','timeout','source_io','worker_exit','watch_interrupted'].entries()) {
  const at = now - (i+1)*dayMs, id = 7-i
  fixture.incident.push([id,at,'collection','failed',code,true],
    [id,at+31000,'collection','resumed','collecting',false],
    [id,at+65000,'collection','resolved','recovered',true])
}

export function demoRequest(action: string) {
  if (action === 'pause' || action === 'resume') {
    fixture.manager.paused = action === 'pause'
    return {...fixture.manager}
  }
  return {...fixture, manager: {...fixture.manager}}
}
