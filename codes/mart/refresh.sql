-- The caller opens a repeatable read transaction AFTER taking the session lock.
-- No triggers or update permissions on the ingestion or audit tables are needed.
CREATE FUNCTION mart_control.refresh_v1(p_origin text, p_cores integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp SET TimeZone = 'Asia/Seoul'
AS $refresh$
DECLARE
    started timestamptz := clock_timestamp();
    zone_name text := 'Asia/Seoul';
    lo date;
    hi date;
    result jsonb;
BEGIN
    IF p_origin NOT IN ('install','manual','dashboard','audit','catchup','test')
       OR p_cores IS NULL OR p_cores<1 OR current_setting('transaction_isolation') <> 'repeatable read' THEN
        RAISE EXCEPTION 'mart_invalid_context';
    END IF;
    IF NOT pg_try_advisory_xact_lock(19031,8187) THEN RAISE EXCEPTION 'mart_busy'; END IF;
    IF (SELECT day_zone FROM ops.quality_runs WHERE day_zone IS NOT NULL
        ORDER BY started_at DESC,run_id DESC LIMIT 1) IS DISTINCT FROM zone_name
        AND EXISTS(SELECT FROM ops.quality_runs WHERE day_zone IS NOT NULL) THEN
        RAISE EXCEPTION 'mart_zone_mismatch';
    END IF;

    -- Compare identifiers and row versions, not just the latest timestamp.
    -- Replayed older samples, removed rows and updated batch membership are visible.
    CREATE TEMP TABLE cu_delta ON COMMIT DROP AS
    WITH membership AS (
       SELECT t.batch_id,count(*) n FROM raw.turns t
       WHERE NOT EXISTS (SELECT FROM analytics.excluded_threads x WHERE x.thread_id=t.thread_id)
       GROUP BY 1
    ), keys AS (
       SELECT e.kind,e.event_id AS source_id,e.xmin::text AS revision,
              to_timestamp(e.at_ms/1000.0) AS bucket,NULL::date AS through_day
       FROM ops.events e WHERE kind IN ('sync_sample','resource_sample')
       UNION ALL
       SELECT 'batch',b.batch_id::text,b.xmin::text||'/'||coalesce(m.n,0)::text,b.completed_at,NULL
       FROM raw.ingestion_batches b LEFT JOIN membership m USING(batch_id)
       WHERE source='codex_incremental' AND status IN ('completed','partial') AND completed_at IS NOT NULL
       UNION ALL
       SELECT 'audit',q.run_id::text,q.xmin::text,coalesce(covered_from,covered_through)::timestamptz,covered_through
       FROM ops.quality_runs q WHERE q.status='completed' AND q.day_zone=zone_name AND covered_through IS NOT NULL
       UNION ALL
       SELECT 'slice',s.scope_hash,s.xmin::text||'/'||s.run_id,s.event_day::timestamptz,s.event_day
       FROM ops.audit_slices s WHERE event_day IS NOT NULL AND s.day_zone=zone_name
    )
    SELECT kind,source_id,old.bucket AS old_at,old.through_day AS old_through,
           k.bucket AS new_at,k.through_day AS new_through,k.revision
    FROM keys k FULL JOIN mart_control.source_keys old USING(kind,source_id)
    WHERE (old.revision,old.bucket,old.through_day) IS DISTINCT FROM (k.revision,k.bucket,k.through_day);
    ANALYZE cu_delta;

    CREATE TEMP TABLE cu_hours(h timestamptz PRIMARY KEY) ON COMMIT DROP;
    INSERT INTO cu_hours
    SELECT DISTINCT date_trunc('hour',a) FROM cu_delta d
    CROSS JOIN LATERAL (VALUES(d.old_at),(d.new_at)) v(a)
    WHERE kind='batch' AND a IS NOT NULL;
    INSERT INTO cu_hours SELECT date_trunc('hour',metric_at) FROM mart.collection_runs r
    JOIN cu_delta d ON d.source_id=r.event_id AND d.kind='sync_sample' ON CONFLICT DO NOTHING;

    DELETE FROM mart.collection_runs r USING cu_delta d
    WHERE d.source_id=r.event_id AND d.kind='sync_sample';
    INSERT INTO mart.collection_runs
    SELECT e.event_id,m.run_id,d.new_at,t.committed,coalesce(t.committed,d.new_at),
        m.scan_mode,m.new_events,m.sources,m.pending,m.failed,m.new_quarantines,m.partial_measurement,
        m.added_events,m.session_bytes,m.trace_bytes,m.rechecked_bytes,m.session_files,m.trace_files,
        m.total_us,m.prepare_us,m.recheck_us,m.extract_us,m.load_us,m.verify_us,
        m.worker_cpu_us,m.worker_elapsed_ms,m.worker_peak_bytes
    FROM cu_delta d JOIN ops.events e ON e.event_id=d.source_id AND d.kind='sync_sample'
    CROSS JOIN LATERAL jsonb_to_record(e.details) AS m(run_id text,committed_ms bigint,
        scan_mode text,new_events bigint,sources bigint,pending bigint,failed bigint,new_quarantines bigint,
        partial_measurement boolean,added_events bigint,session_bytes bigint,trace_bytes bigint,
        rechecked_bytes bigint,session_files bigint,trace_files bigint,total_us bigint,
        prepare_us bigint,recheck_us bigint,extract_us bigint,load_us bigint,verify_us bigint,
        worker_cpu_us bigint,worker_elapsed_ms bigint,worker_peak_bytes bigint)
    CROSS JOIN LATERAL (SELECT to_timestamp(m.committed_ms/1000.0) committed) t
    WHERE d.new_at IS NOT NULL;
    INSERT INTO cu_hours SELECT date_trunc('hour',metric_at) FROM mart.collection_runs r
    JOIN cu_delta d ON d.source_id=r.event_id AND d.kind='sync_sample' ON CONFLICT DO NOTHING;

    IF EXISTS(SELECT FROM cu_hours) THEN
        ANALYZE cu_hours;
        DELETE FROM mart.collection_hourly x USING cu_hours WHERE hour_start=h;
        -- Aggregate the two sources independently. A run can contain several batches.
        INSERT INTO mart.collection_hourly
        WITH batches AS (
           SELECT h,b.batch_id,(record_counts->>'events')::bigint n
           FROM raw.ingestion_batches b JOIN cu_hours ON date_trunc('hour',b.completed_at)=h
           WHERE b.source='codex_incremental' AND b.status IN ('completed','partial')
        ), turns AS (
           SELECT t.batch_id,count(*) n FROM raw.turns t JOIN batches USING(batch_id)
           WHERE NOT EXISTS (SELECT FROM analytics.excluded_threads x WHERE x.thread_id=t.thread_id)
           GROUP BY 1
        ), counts AS (
           SELECT h,count(*) nb,sum(coalesce(t.n,0)) nt,
                  CASE WHEN count(b.n)=count(*) THEN sum(b.n) END ne
           FROM batches b LEFT JOIN turns t USING(batch_id) GROUP BY 1
        ), sizes AS (
           SELECT h,count(*) added,count(session_bytes+trace_bytes) measured,
                  sum(session_bytes::numeric+trace_bytes) bytes
           FROM mart.collection_runs JOIN cu_hours ON date_trunc('hour',metric_at)=h
           WHERE added_events>0 GROUP BY 1
        )
        SELECT h,coalesce(nb,0),coalesce(nt,0),ne,coalesce(added,0),coalesce(measured,0),bytes
        FROM counts FULL JOIN sizes USING(h);
    END IF;

    -- Source coverage is a calendar, even on days without an eligible record.
    CREATE TEMP TABLE cu_days(d date PRIMARY KEY) ON COMMIT DROP;
    SELECT least(min(covered_from),min(covered_through)) INTO lo
    FROM ops.quality_runs WHERE day_zone=zone_name;
    SELECT through_day INTO hi FROM ops.audit_schedule(now(),zone_name);
    INSERT INTO cu_days SELECT lo+i FROM generate_series(0,hi-lo) i
    WHERE NOT EXISTS(SELECT FROM mart.quality_daily WHERE event_day=lo+i);
    INSERT INTO cu_days SELECT DISTINCT event_day FROM mart.quality_daily
    WHERE lo IS NULL OR event_day NOT BETWEEN lo AND hi ON CONFLICT DO NOTHING;
    INSERT INTO cu_days
    SELECT a::date+i FROM cu_delta
    CROSS JOIN LATERAL (VALUES(old_at,old_through),(new_at,new_through)) v(a,z)
    CROSS JOIN LATERAL generate_series(0,z-a::date) i
    WHERE kind IN ('slice','audit') AND a::date+i BETWEEN lo AND hi ON CONFLICT DO NOTHING;
    IF EXISTS(SELECT FROM cu_days) THEN
        DELETE FROM mart.quality_daily q USING cu_days WHERE q.event_day=d;
        INSERT INTO mart.quality_daily
        SELECT event_day,day_zone,day_status,table_name,rule_name,assessed,errors,deferred,unverified,occurred,unresolved,occurrence_total,legacy
        FROM mart_control.quality_source JOIN cu_days ON event_day=d;
    END IF;

    CREATE TEMP TABLE cu_resource(d date PRIMARY KEY) ON COMMIT DROP;
    INSERT INTO cu_resource SELECT DISTINCT h::date FROM cu_hours;
    -- Changing the last sample before midnight can also change the next day's delta.
    INSERT INTO cu_resource
    SELECT a::date FROM cu_delta d
    CROSS JOIN LATERAL (VALUES(d.old_at),(d.new_at),(d.old_at+interval '2 hours'),
                               (d.new_at+interval '2 hours')) v(a)
    WHERE kind='resource_sample' AND a IS NOT NULL ON CONFLICT DO NOTHING;
    IF EXISTS(SELECT FROM cu_resource) THEN
        ANALYZE cu_resource;
        DELETE FROM mart.resource_daily USING cu_resource WHERE metric_day=d;
        INSERT INTO mart.resource_daily
        SELECT metric_at::date,'Collector',sum(worker_cpu_us) FILTER(WHERE good),
               sum(worker_elapsed_ms) FILTER(WHERE good),count(*) FILTER(WHERE good),
               sum(worker_peak_bytes),count(worker_peak_bytes),max(worker_peak_bytes)
        FROM mart.collection_runs JOIN cu_resource ON metric_at::date=d
        CROSS JOIN LATERAL (SELECT worker_elapsed_ms>0 AND worker_cpu_us IS NOT NULL good) g GROUP BY 1;

        CREATE TEMP TABLE cu_points ON COMMIT DROP AS
        SELECT e.at_ms,e.instance_id,e.seq,to_timestamp(e.at_ms/1000.0) AS sampled,
               e.details->>'guard_started_filetime' AS boot,m.*
        FROM ops.events e CROSS JOIN LATERAL jsonb_to_record(e.details)
          AS m(guard_cpu_us bigint,guard_rss_bytes bigint,cluster_bytes bigint,
               trace_bytes bigint,backups_bytes bigint,free_bytes bigint)
        WHERE e.kind='resource_sample' AND EXISTS (
             SELECT FROM cu_resource WHERE to_timestamp(e.at_ms/1000.0)::date IN (d,d-1)
        );
        INSERT INTO mart.resource_daily
        WITH consecutive AS (
            SELECT *,at_ms-lag(at_ms) OVER w AS elapsed,
                     guard_cpu_us-lag(guard_cpu_us) OVER w AS cpu
            FROM cu_points WINDOW w AS (PARTITION BY instance_id,boot ORDER BY at_ms,seq)
        )
        SELECT sampled::date,'Manager',sum(cpu) FILTER (WHERE good),sum(elapsed) FILTER (WHERE good),
               count(*) FILTER (WHERE good),sum(guard_rss_bytes),count(guard_rss_bytes),max(guard_rss_bytes)
        FROM consecutive JOIN cu_resource ON sampled::date=d
        CROSS JOIN LATERAL (SELECT boot IS NOT NULL AND elapsed>0 AND elapsed<7200000 AND cpu>=0 good) g
        GROUP BY 1;

        DELETE FROM mart.storage_daily USING cu_resource WHERE metric_day=d;
        INSERT INTO mart.storage_daily
        WITH latest AS (
           SELECT DISTINCT ON (d) d,p.* FROM cu_points p JOIN cu_resource ON sampled::date=d
           ORDER BY d,sampled DESC,instance_id DESC,seq DESC
        )
        SELECT d,v.label,sampled,v.bytes FROM latest
        CROSS JOIN LATERAL (VALUES ('database',cluster_bytes),('trace',trace_bytes),
                                   ('backup',backups_bytes),('free',free_bytes)) v(label,bytes);
        DROP TABLE cu_points;
    END IF;
    DELETE FROM mart_control.source_keys s USING cu_delta x
      WHERE (s.kind,s.source_id)=(x.kind,x.source_id) AND x.new_at IS NULL;
    INSERT INTO mart_control.source_keys SELECT kind,source_id,revision,new_at,new_through FROM cu_delta
    WHERE new_at IS NOT NULL
    ON CONFLICT(kind,source_id) DO UPDATE SET revision=excluded.revision,
      bucket=excluded.bucket,through_day=excluded.through_day;
    INSERT INTO mart_control.refresh_log(origin,began_at,finished_at,changed_keys,changed_hours,
                                         quality_days,resource_days,core_count,zone)
    SELECT p_origin,started,clock_timestamp(),(SELECT count(*) FROM cu_delta),(SELECT count(*) FROM cu_hours),
           (SELECT count(*) FROM cu_days),(SELECT count(*) FROM cu_resource),p_cores,zone_name
    RETURNING jsonb_build_object('origin',origin,'keys',changed_keys,'hours',changed_hours,
         'quality_days',quality_days,'resource_days',resource_days,
         'ms',round(1000*extract(epoch FROM finished_at-began_at),1)) INTO result;
    DROP TABLE cu_days, cu_hours, cu_resource, cu_delta;
    RETURN result;
END
$refresh$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA mart_control FROM PUBLIC;
