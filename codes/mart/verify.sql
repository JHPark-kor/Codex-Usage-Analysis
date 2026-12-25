-- Compare against source columns in the same DB snapshot. Any mismatch aborts installation.
CREATE TEMP TABLE cu_comparison(area text PRIMARY KEY,differences bigint NOT NULL) ON COMMIT DROP;

WITH expected AS (
 SELECT event_id,details->>'run_id' run_id,at_ms, (details->>'committed_ms')::bigint committed,
        details->>'scan_mode' mode, (details->>'partial_measurement')::boolean partial,
        ARRAY(SELECT (details->>k)::bigint FROM unnest(ARRAY['new_events','sources','pending','failed',
         'new_quarantines','added_events','session_bytes','trace_bytes','rechecked_bytes','session_files',
         'trace_files','total_us','prepare_us','recheck_us','extract_us','load_us','verify_us',
         'worker_cpu_us','worker_elapsed_ms','worker_peak_bytes']) k) vals,
        coalesce(details @> '{"scan_mode":"changes","pending":0,"failed":0,"new_quarantines":0,"partial_measurement":false}'
          AND details->>'committed_ms' IS NOT NULL AND details->>'total_us' IS NOT NULL
          AND (details->>'added_events')::bigint>0,false) ok
 FROM ops.events WHERE kind='sync_sample'
)
INSERT INTO cu_comparison SELECT 'runs',count(*) FROM expected s FULL JOIN mart.collection_runs r USING(event_id)
 WHERE (s.run_id,s.at_ms,s.committed,s.mode,s.partial,s.vals,s.ok) IS DISTINCT FROM
 (r.run_id,(extract(epoch FROM r.observed_at)*1000)::bigint,(extract(epoch FROM r.committed_at)*1000)::bigint,
  r.scan_mode,r.partial_measurement,ARRAY[r.new_events,r.files,r.pending,r.failed,r.new_quarantines,
  r.added_events,r.session_bytes,r.trace_bytes,r.rechecked_bytes,r.session_files,r.trace_files,r.total_us,
  r.prepare_us,r.recheck_us,r.extract_us,r.load_us,r.verify_us,r.worker_cpu_us,r.worker_elapsed_ms,r.worker_peak_bytes],r.eligible);

WITH b AS (
 SELECT batch_id,date_trunc('hour',completed_at) h,(record_counts->>'events')::bigint ne
 FROM raw.ingestion_batches WHERE source='codex_incremental' AND status IN ('completed','partial')
   AND completed_at IS NOT NULL
), x AS (
 SELECT h,count(*) nb, CASE WHEN count(ne)=count(*) THEN sum(ne) END ne FROM b GROUP BY h
), t AS (
 SELECT h,count(*) nt FROM b JOIN raw.turns USING(batch_id)
 LEFT JOIN analytics.excluded_threads ex USING(thread_id) WHERE ex.thread_id IS NULL GROUP BY h
), v AS (
 SELECT date_trunc('hour',to_timestamp(coalesce((details->>'committed_ms')::bigint,at_ms)/1000.0)) h,
   count(*) nr, count(n) nm,sum(n) n FROM ops.events
 CROSS JOIN LATERAL (SELECT (details->>'session_bytes')::numeric+(details->>'trace_bytes')::numeric n) m
 WHERE kind='sync_sample' AND (details->>'added_events')::bigint>0 GROUP BY 1
), expected AS (
 SELECT h,coalesce(nb,0) nb,coalesce(nt,0) nt,ne,coalesce(nr,0) nr,coalesce(nm,0) nm,n
 FROM x FULL JOIN v USING(h) LEFT JOIN t USING(h)
)
INSERT INTO cu_comparison SELECT 'hours',count(*) FROM expected s
 FULL JOIN mart.collection_hourly r ON s.h=r.hour_start
 WHERE (s.nb,s.nt,s.ne,s.nr,s.nm,s.n) IS DISTINCT FROM
       (r.batch_count,r.turn_count,r.event_count,r.added_runs,r.measured_runs,r.new_bytes);

WITH src AS (SELECT event_day,day_zone,day_status,table_name,rule_name,assessed,errors,deferred,unverified,occurred,unresolved,occurrence_total,legacy
             FROM mart_control.quality_source), diff AS (
  (SELECT * FROM src EXCEPT ALL SELECT * FROM mart.quality_daily)
  UNION ALL (SELECT * FROM mart.quality_daily EXCEPT ALL SELECT * FROM src)
)
INSERT INTO cu_comparison SELECT 'quality',count(*) FROM diff;

WITH src AS (
 SELECT DISTINCT ON (d,location) d,location,t,(details->>k)::bigint bytes
 FROM ops.events CROSS JOIN LATERAL (SELECT to_timestamp(at_ms/1000.0) t) ts
 CROSS JOIN LATERAL (SELECT t::date d) dates
 CROSS JOIN (VALUES('database','cluster_bytes'),('backup','backups_bytes'),('trace','trace_bytes'),('free','free_bytes')) p(location,k)
 WHERE kind='resource_sample' ORDER BY d,location,at_ms DESC,instance_id DESC,seq DESC
)
INSERT INTO cu_comparison SELECT 'storage',count(*) FROM src s FULL JOIN mart.storage_daily r
 ON s.d=r.metric_day AND s.location=r.location WHERE (s.t,s.bytes) IS DISTINCT FROM (r.measured_at,r.bytes);

WITH points AS (
 SELECT to_timestamp(at_ms/1000.0)::date d,at_ms,seq,instance_id,details->>'guard_started_filetime' boot,
        (details->>'guard_cpu_us')::numeric cpu,(details->>'guard_rss_bytes')::numeric mem FROM ops.events
 WHERE kind='resource_sample'
), raw_metrics AS (
 SELECT a.d,'Manager' program,a.mem,a.cpu-b.cpu cpu,a.at_ms-b.at_ms elapsed FROM points a
 LEFT JOIN LATERAL (SELECT * FROM points p WHERE p.boot=a.boot AND p.instance_id=a.instance_id
       AND (p.at_ms,p.seq)<(a.at_ms,a.seq) ORDER BY p.at_ms DESC,p.seq DESC LIMIT 1) b ON true
 UNION ALL
 SELECT to_timestamp(coalesce((details->>'committed_ms')::bigint,at_ms)/1000.0)::date,
    'Collector',(details->>'worker_peak_bytes')::bigint,(details->>'worker_cpu_us')::bigint,
    (details->>'worker_elapsed_ms')::bigint FROM ops.events WHERE kind='sync_sample'
), expected AS (
 SELECT d,program,sum(cpu) FILTER(WHERE valid) c,sum(elapsed) FILTER(WHERE valid) t,
        count(*) FILTER(WHERE valid) n,sum(mem) m,count(mem) f,max(mem) peak
 FROM raw_metrics CROSS JOIN LATERAL (SELECT cpu>=0 AND elapsed>0 AND (program='Collector' OR elapsed<7200000) valid) ok
 GROUP BY d,program
)
INSERT INTO cu_comparison SELECT 'resources',count(*) FROM expected s FULL JOIN mart.resource_daily r
 ON s.d=r.metric_day AND s.program=r.program
 WHERE (s.c,s.t,s.n,s.m,s.f,s.peak) IS DISTINCT FROM
       (r.cpu_us,r.elapsed_ms,r.cpu_intervals,r.memory_sum_bytes,r.memory_samples,r.memory_max_bytes);
SELECT json_object_agg(area,differences) FROM cu_comparison;
DO $check$
DECLARE bad text;
BEGIN
 SELECT string_agg(area||'='||differences,',') INTO bad FROM cu_comparison WHERE differences<>0;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'mart_mismatch %',bad; END IF;
END
$check$;
DROP TABLE cu_comparison;
