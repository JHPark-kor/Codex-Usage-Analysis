"""Run with a local release binary. All writes are inside a disposable loopback cluster."""
from pathlib import Path
import json
import os
import sys
import tempfile
import subprocess
from datetime import datetime, timezone, timedelta

CODES = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(CODES))
import mart
try:
    mart.pipeline_file('tests/phase5_smoke.py')
except FileNotFoundError as error:
    raise SystemExit(str(error)) from None
sys.path.insert(0,str(mart.PIPELINE/'tests'))
from phase5_smoke import sandbox, need, block, encode

def checks(cli,db,root,env):
    def eq(sql,want):
        got=db(sql)
        need(got==str(want), f"{sql[:92]} expected {want} got {got}")
    def sync():
        result=json.loads(cli('mart-refresh'))
        need(result['status']=='updated',result)
        return result['result']
    def insert(i,at,kind,fields):
        ms=int(datetime.fromisoformat(at+'+09:00').timestamp()*1000)
        db(f"""INSERT INTO ops.events(event_id,instance_id,seq,at_ms,incident_id,kind,phase,severity,
               code,message,attempt,notify,details)
               VALUES('{i:064x}',repeat('a',32),{i},{ms},repeat('b',64),'{kind}','ok','info',
                'fixture','fixture',0,false,'{json.dumps(fields)}')""")
    def point(i,at,boot,cpu,size):
        insert(i,at,'resource_sample',dict(guard_started_filetime=boot,guard_cpu_us=cpu,
            guard_rss_bytes=100*i,cluster_bytes=size,backups_bytes=0,free_bytes=1200-size))
    def run(i,at,duration,**kw):
        ms=int(datetime.fromisoformat(at+'+09:00').timestamp()*1000)
        data=dict(run_id=str(i),scan_mode='changes',pending=0,failed=0,new_quarantines=0,added_events=1,
          committed_ms=ms,partial_measurement=False,total_us=duration*1000,session_bytes=6,
          trace_bytes=4,sources=1,worker_cpu_us=100,worker_elapsed_ms=duration,worker_peak_bytes=1000)
        data.update(kw)
        insert(i,at,'sync_sample',data)
    cli('ops-setup')
    (root/'sessions').mkdir()
    (root/'traces').mkdir()
    (root/'state').mkdir()
    dirs=(root/'sessions',root/'traces',root/'state')
    (dirs[2]/'quality.json').write_bytes(encode(dict(time_zone='Asia/Seoul')))
    day=(datetime.now(timezone.utc)-timedelta(days=3)).isoformat()
    (dirs[0]/'rollout-s.jsonl').write_bytes(block(
        dict(type='session_meta',timestamp=day,payload=dict(id='S')),
        dict(type='event_msg',timestamp=day,payload=dict(type='task_started',turn_id='T')),
        dict(type='event_msg',timestamp=day,payload=dict(type='item_completed',turn_id='T',
             item=dict(type='UserMessage',id='M',content=[dict(type='text',text='fixture')]))),
        dict(type='event_msg',timestamp=day,payload=dict(type='task_complete',turn_id='T'))))
    cli('guard-sync',*dirs)
    out=json.loads(cli('audit',*dirs))
    need(out['audit']=='completed' and out['mart']['status']=='not_installed',out)
    db(mart.LOCK+mart.ddl()+mart.refresh('install')+'COMMIT;')
    print('PASS independent audit without dashboard and transactional bootstrap')
    run(1,'2026-01-31T23:10',10)
    run(2,'2026-01-31T23:25',20)
    run(3,'2026-01-31T23:59:59',30)
    run(4,'2026-02-01T00:00',100)
    run(5,'2026-02-01T00:02',1,scan_mode='full')
    run(6,'2026-02-01T00:03',1,pending=1)
    run(7,'2026-02-01T00:05',1,partial_measurement=True)
    point(8,'2026-01-31T23:55',1,1000,300)
    point(9,'2026-02-01T00:05',1,4000,400)
    point(10,'2026-02-01T00:10',2,5000,500)
    point(11,'2026-02-01T05:10',2,11000,600)
    db("""INSERT INTO raw.ingestion_batches(batch_id,source,period_start,period_end,completed_at,status,
         source_count,record_counts,schema_version)
         SELECT gen_random_uuid(),'codex_incremental',now(),now(),'2026-01-31 23:25+09',s,1,
           '{"events":8}','test' FROM (VALUES('partial'),('completed'),('failed')) v(s)""")
    sync()
    need(sync()['keys']==0,'duplicate write')
    eq("""SELECT concat_ws(',',batch_count,event_count,new_bytes) FROM mart.collection_hourly
          WHERE hour_start='2026-01-31 23:00+09'""",'2,16,30')
    eq("""SELECT concat_ws(',',n,round(average,2),median,round(p95::numeric,2),round(sample_sd,2))
       FROM mart.performance('2026-01-01','2026-03-01','week') WHERE metric='total_ms'""",'4,40.00,25,89.50,40.82')
    eq("""SELECT string_agg(n::text,',' ORDER BY period_start) FROM
        mart.performance('2026-01-01','2026-03-01','month') WHERE metric='total_ms'""",'3,1')
    eq("""SELECT count(*) FROM mart.performance('2026-01-01','2026-03-01','week')
       WHERE metric='recheck_ms' AND n=0 AND median IS NULL""",1)
    eq("""SELECT concat_ws(',',cpu_us,elapsed_ms,memory_samples) FROM mart.resource_daily
          WHERE metric_day='2026-02-01' AND program='Manager'""",'3000,600000,3')
    eq("SELECT bytes FROM mart.storage_daily WHERE metric_day='2026-02-01' AND location='database'",600)
    eq("SELECT bytes IS NULL FROM mart.storage_daily WHERE metric_day='2026-02-01' AND location='trace'",'t')
    eq("SELECT change_bytes FROM mart.storage('2026-01-01','2026-03-01','month') WHERE location='database' AND period_start='2026-02-01'",300)
    eq("SELECT measured_bytes FROM mart.volume('2026-01-01','2026-03-01','week')",70)
    eq("SELECT average_bytes=1000 AND max_bytes=1000 AND samples=7 FROM mart.resources('2026-01-01','2026-03-01','week') WHERE program='Collector'",'t')
    print('PASS week/month boundaries, median, P95, SD, missing stages, restart and gap')
    point(12,'2026-01-31T23:58',1,2500,380)
    run(13,'2026-01-31T23:45',21)
    db("INSERT INTO analytics.excluded_threads(thread_id) VALUES('S')")
    delta=sync()
    need(delta['keys']==3,delta)
    eq("SELECT sum(turn_count) FROM mart.collection_hourly",0)
    eq("SELECT cpu_us FROM mart.resource_daily WHERE metric_day='2026-02-01' AND program='Manager'",1500)
    eq("SELECT new_bytes FROM mart.collection_hourly WHERE hour_start='2026-01-31 23:00+09'",40)
    db("DELETE FROM analytics.excluded_threads; DELETE FROM ops.events WHERE seq=13")
    sync()
    eq("SELECT sum(turn_count) FROM mart.collection_hourly",1)
    eq("SELECT new_bytes FROM mart.collection_hourly WHERE hour_start='2026-01-31 23:00+09'",30)
    print('PASS late prior-day arrival, affected next day, excluded thread, deletion and replay')
    actual=json.loads(cli('audit-due',*dirs))
    need(actual['audit']=='completed' and actual['mart']['status']=='updated',actual)
    due=json.loads(cli('audit-due',*dirs))
    need(due['audit']=='not_due' and due['mart']['status']=='current',due)
    eq("SELECT count(*) FROM mart_control.refresh_log WHERE origin='audit'",1)
    db("CREATE TABLE q_saved AS SELECT * FROM raw.messages WHERE thread_id='S'; DELETE FROM raw.messages WHERE thread_id='S'")
    result=json.loads(cli('audit-recheck',*dirs))
    need(result['mart']['status']=='updated',result)
    eq("""SELECT sum(errors) FROM mart.quality_daily WHERE table_name='messages'
        AND rule_name='row_missing'""",1)
    result=json.loads(cli('audit-recheck',*dirs))
    eq("""SELECT sum(errors) FROM mart.quality_daily WHERE table_name='messages'
        AND rule_name='row_missing'""",1)
    eq("SELECT sum(errors) FROM mart.quality(current_date-10,current_date,'week') WHERE table_name='messages' AND rule_name='row_missing'",1)
    db("INSERT INTO raw.messages SELECT * FROM q_saved")
    cli('audit-recheck',*dirs)
    eq("SELECT sum(occurred),sum(unresolved),sum(errors) FROM mart.quality_daily WHERE table_name='messages' AND rule_name='row_missing'",'1|0|0')
    db(mart.LOCK+mart.upgrade()+mart.refresh('install')+'COMMIT;')
    eq("SELECT sum(occurred),sum(unresolved) FROM mart.quality_daily WHERE table_name='messages' AND rule_name='row_missing'",'1|0')
    print('PASS completed audit refresh, repeated detection, repair and mart upgrade')
    old_count=db('SELECT count(*) FROM mart_control.refresh_log')
    run(14,'2026-02-01T09:00',-1)
    fail=json.loads(cli('audit',*dirs))
    need(fail['audit']=='completed' and fail['mart']['status']=='refresh_failed',fail)
    eq("SELECT count(*) FROM mart_control.refresh_log",old_count)
    eq("SELECT count(*) FROM mart.collection_runs WHERE run_id='14'",0)
    db("""UPDATE ops.events SET details=details||'{"total_us":10000,"worker_elapsed_ms":10}' WHERE seq=14""")
    catch=json.loads(cli('audit-due',*dirs))
    need(catch['mart'].get('result',{}).get('origin')=='catchup',catch)
    eq("SELECT count(*) FROM mart.collection_runs WHERE run_id='14'",1)
    print('PASS forced mart failure preserves audit and previous mart, catch-up on next check')
    db(mart.LOCK+(mart.SQL/'verify.sql').read_text(encoding='utf8')+'COMMIT;')
    pair=[subprocess.Popen([str(EXE),'mart-refresh'],stdout=subprocess.PIPE,env=env,
          creationflags=subprocess.CREATE_NO_WINDOW) for _ in range(2)]
    for proc in pair:
        need(json.loads(proc.communicate(timeout=40)[0])['result']['keys']==0,'concurrent refresh')
    rows=db((CODES/'snapshot.sql').read_text(encoding='utf8')).splitlines()
    need(any(json.loads(row)[0]=='mart_time' for row in rows),'dashboard read')
    # Adjacent legacy probe failure + successful update form one incident.
    # A missing resume, different previous version or installation does not.
    snap=(CODES/'snapshot.sql').read_text(encoding='utf8')
    live=snap[:snap.index("SELECT json_build_array('mart_time'")]+snap[snap.index("WITH entries AS"):]
    def history():
        data=list(map(json.loads,db(live).splitlines()))
        need(not any(e[0] in ('run','volume') for e in data),'live endpoint expanded to full mart')
        return [e for e in data if e[0]=='incident' and e[3]=='update']
    db("""INSERT INTO ops.events(event_id,instance_id,seq,at_ms,incident_id,kind,phase,severity,code,message,attempt,notify,details)
       SELECT md5('probe'||n)||md5(n::text),repeat('d',32),n,
          (extract(epoch from now())*1000)::bigint+n,repeat(CASE WHEN n=1 THEN '1' ELSE '2' END,64),
          'update',phase,CASE WHEN n<=2 THEN 'warn' ELSE 'info' END,code,'test',0,false,
          jsonb_build_object('version',CASE WHEN n=1 THEN '1.0' ELSE '2.0' END,'previous','1.0')
       FROM (VALUES(1,'failed','adapter_unavailable'),(2,'detected','version_changed'),(3,'verified','probe_ok'),
                   (4,'resumed','update_resume'),(5,'resolved','update_complete')) x(n,phase,code)""")
    seen=history()
    need(len(seen)==5 and len({v[1] for v in seen})==1 and seen[-1][4]=='resolved','legacy update chain')
    eq("SELECT count(distinct incident_id) FROM ops.events WHERE instance_id=repeat('d',32)",2)
    for change in ["details='{}'", "instance_id=repeat('e',32)", "code='different'"]:
        db(f"UPDATE ops.events SET {change} WHERE instance_id=repeat('d',32) AND seq=2")
        need(len({v[1] for v in history()})>1,'unrelated failures merged')
        db("""UPDATE ops.events SET details='{"version":"2.0","previous":"1.0"}',
              instance_id=repeat('d',32),code='version_changed' WHERE kind='update' AND seq=2""")
    db("DELETE FROM ops.events WHERE instance_id=repeat('d',32) AND seq=4")
    need(len({v[1] for v in history()})==2,'missing resume falsely closed incident')
    print('PASS live view, legacy probe chain, partial and unrelated updates')
    print('PASS five source checks, simultaneous refreshes and read-only dashboard')

if __name__=='__main__':
    EXE=Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix='mart-fixture-') as tmp:
        base=Path(tmp).resolve()
        with sandbox(EXE,base,provide_env=True) as (cli,db,env):
            checks(cli,db,base,env)
    if '--guard' in sys.argv:
        from phase8_audit import checks as regression
        with tempfile.TemporaryDirectory(prefix='mart-guard-') as tmp:
            base=Path(tmp).resolve()
            with sandbox(EXE,base,provide_env=True) as (cli,db,env):
                cli('ops-setup')
                db(mart.LOCK+mart.ddl()+mart.refresh('install')+'COMMIT;')
                regression(base,EXE,cli,db,env)
                need(db("""SELECT EXISTS(SELECT FROM mart_control.refresh_log m
                 WHERE m.origin='audit' AND m.began_at>=(SELECT max(finished_at)
                 FROM ops.quality_runs WHERE run_type='scheduled' AND status='completed'))""")=='t',
                     'automatic refresh did not follow last scheduled check')
                print('PASS Manager to scheduled audit to mart')
