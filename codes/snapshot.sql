-- One consistent snapshot. Never return raw message bodies, paths, IDs or settings.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'Asia/Seoul';
SET LOCAL statement_timeout = '12s';
SET LOCAL lock_timeout = '1s';
SELECT json_build_array('clock', floor(extract(epoch FROM now())*1000)::bigint);
SELECT json_build_array('mart_time',floor(extract(epoch FROM finished_at)*1000)::bigint)
FROM mart_control.refresh_log ORDER BY id DESC LIMIT 1;
SELECT json_build_array('run',round(extract(epoch FROM observed_at)*1000)::bigint,new_events,files,
  pending,failed,new_quarantines,scan_mode,round(extract(epoch FROM committed_at)*1000)::bigint,
  partial_measurement,added_events,session_bytes,trace_bytes,rechecked_bytes,session_files,trace_files,
  total_us,prepare_us,recheck_us,extract_us,load_us,verify_us,worker_cpu_us,worker_elapsed_ms,worker_peak_bytes)
FROM mart.collection_runs WHERE metric_at >= (current_date-29)::timestamptz ORDER BY metric_at,event_id;

SELECT json_build_array('volume',period_start,turns,events,measured_bytes)
FROM mart.volume(current_date-29,current_date+1) ORDER BY period_start;

SELECT json_build_array('daily_resource',metric_day,program,cpu_us,elapsed_ms,
  memory_sum_bytes/nullif(memory_samples,0),memory_max_bytes)
FROM mart.resource_daily WHERE metric_day>=current_date-29 ORDER BY metric_day,program;
SELECT json_build_array('daily_storage',metric_day,round(extract(epoch FROM measured_at)*1000)::bigint,
  max(bytes) FILTER (WHERE location='database'),max(bytes) FILTER (WHERE location='trace'),
  max(bytes) FILTER (WHERE location='backup'),max(bytes) FILTER (WHERE location='free'))
FROM mart.storage_daily WHERE metric_day>=current_date-30 GROUP BY metric_day,measured_at ORDER BY metric_day;

-- Keep the individual observations for on-demand resource details.
WITH samples AS (
 SELECT at_ms,details d,instance_id FROM ops.events WHERE kind='resource_sample'
   AND at_ms>=extract(epoch FROM (current_date-30)::timestamptz)*1000
)
SELECT json_build_array('resource',at_ms,
  dense_rank() OVER (ORDER BY instance_id,d->>'guard_started_filetime'),
  d->'guard_cpu_us',d->'guard_rss_bytes',d->'guard_peak_bytes',
  d->'cluster_bytes',d->'trace_bytes',d->'backups_bytes',d->'free_bytes')
FROM samples ORDER BY at_ms;

-- Ignore normal waiting, notifications acknowledging a command, and roll-ups
-- already represented by per-source records. Keep older outstanding cases.
WITH entries AS (
 -- Older Managers split a failed probe from the same pause when the version
 -- changed. Require the exact adjacent update sequence in one installation.
 WITH updates AS (
   SELECT instance_id,incident_id,phase,code,details,
     lag(incident_id) OVER w prior_id,lag(code) OVER w prior_code,
     lag(phase) OVER w prior_phase,lag(details->>'version') OVER w prior_version,
     array_agg(code) OVER chain AS codes, array_agg(phase) OVER chain AS phases,
     bool_and(incident_id IS NOT NULL) OVER chain AS identified,
     min(incident_id) OVER chain AS first_id,max(incident_id) OVER chain AS last_id,
     array_agg(details->>'version') OVER chain AS versions
   FROM ops.events WHERE kind='update'
   WINDOW w AS (PARTITION BY instance_id ORDER BY seq),
          chain AS (w ROWS BETWEEN CURRENT ROW AND 3 FOLLOWING)
 ), bridges AS (
   SELECT instance_id,incident_id,prior_id FROM updates
   WHERE prior_code='adapter_unavailable' AND prior_phase='failed'
     AND prior_version=details->>'previous' AND prior_version<>details->>'version'
     AND prior_id<>incident_id AND identified AND first_id=last_id
     AND codes=ARRAY['version_changed','probe_ok','update_resume','update_complete']
     AND phases=ARRAY['detected','verified','resumed','resolved']
     AND versions=array_fill(details->>'version',ARRAY[4])
 ), mapped AS (
   SELECT e.instance_id,coalesce(b.prior_id,e.incident_id) incident_id,e.seq,e.kind,e.phase,
          e.code,e.at_ms,e.severity,e.details,e.notify
   FROM ops.events e LEFT JOIN bridges b ON e.kind='update'
    AND (e.instance_id,e.incident_id)=(b.instance_id,b.incident_id)
   WHERE e.kind NOT IN ('sync_sample','resource_sample','source_review','source_decode','source_loss',
                        'control','supervisor') AND e.phase<>'waiting'
 )
 SELECT *,row_number() OVER (PARTITION BY instance_id,incident_id ORDER BY seq DESC) AS last_rank
 FROM mapped
), linked AS (
 -- Older Managers marked a recovered link "partial" when an unrelated
 -- quarantine was still open. Require an isolated cause and a matching
 -- resolved source interval. Never rewrite the original journal.
 SELECT instance_id,incident_id FROM entries
 GROUP BY instance_id,incident_id
 HAVING count(*) FILTER (WHERE code='session_pending')=1
 AND bool_and(code IN ('session_pending','collecting','partial_recovery','sync_ok'))
 AND bool_or(code='partial_recovery' AND (details->>'outstanding')::int=0)
 AND bool_or(CASE WHEN code='session_pending' THEN 1=(
   SELECT count(*) FROM ops.source_errors e WHERE e.source_type='trace' AND e.error_type='session_pending'
   AND e.status='resolved' AND entries.at_ms BETWEEN
     extract(epoch FROM e.first_detected_at)*1000 AND extract(epoch FROM e.resolved_at)*1000) ELSE false END)
), incidents AS (
 SELECT instance_id,incident_id,min(seq) FILTER (WHERE severity IN ('warn','error')) AS first_problem
 FROM entries GROUP BY instance_id,incident_id
 HAVING bool_or(severity IN ('warn','error')) AND
 (max(at_ms)>=extract(epoch FROM (current_date-29)::timestamptz)*1000 OR
   bool_or(last_rank=1 AND phase NOT IN ('resolved','completed','stopped','running')))
)
SELECT json_build_array('incident',dense_rank() OVER (ORDER BY instance_id,incident_id),
  at_ms,kind,CASE WHEN linked.incident_id IS NOT NULL AND code='partial_recovery' THEN 'resolved' ELSE phase END,
  CASE WHEN linked.incident_id IS NOT NULL AND code='partial_recovery' THEN 'recovered' ELSE code END,notify)
FROM entries JOIN incidents USING(instance_id,incident_id) LEFT JOIN linked USING(instance_id,incident_id)
WHERE seq>=first_problem ORDER BY instance_id,seq;

SELECT json_build_array('source',source_type,error_type,status,retry_count,
 floor(extract(epoch FROM first_detected_at)*1000)::bigint,
 floor(extract(epoch FROM last_detected_at)*1000)::bigint,
 floor(extract(epoch FROM resolved_at)*1000)::bigint,outcome)
FROM ops.source_errors WHERE outcome IS DISTINCT FROM 'confirmed_missing'
 AND (resolved_at IS NULL OR resolved_at>=(current_date-29)::timestamptz)
ORDER BY first_detected_at,error_id;

SELECT json_build_array('quality',event_day,day_status,table_name,rule_name,
 occurrence_total,occurred,deferred,unverified,unresolved,legacy) FROM mart.quality_daily
 WHERE event_day>=current_date-29 ORDER BY event_day,table_name,rule_name;
COMMIT;
