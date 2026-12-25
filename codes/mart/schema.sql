-- Installed once, inside the same transaction as the initial fill.
-- Never take ownership of an existing schema or modify a source table.
CREATE SCHEMA mart;
CREATE SCHEMA mart_control;
REVOKE ALL ON SCHEMA mart, mart_control FROM PUBLIC;

CREATE TABLE mart.collection_hourly (
    hour_start timestamptz PRIMARY KEY,
    batch_count bigint NOT NULL CHECK (batch_count>=0),
    turn_count bigint NOT NULL CHECK (turn_count>=0),
    event_count bigint CHECK (event_count>=0),
    added_runs bigint NOT NULL,
    measured_runs bigint NOT NULL CHECK (measured_runs BETWEEN 0 AND added_runs),
    new_bytes numeric CHECK (new_bytes>=0),
    CHECK (batch_count+added_runs>0),
    CHECK ((measured_runs>0)=(new_bytes IS NOT NULL))
);

-- event_id is available even for telemetry produced before run_id was added.
CREATE TABLE mart.collection_runs (
    event_id text PRIMARY KEY,
    run_id text,
    observed_at timestamptz NOT NULL,
    committed_at timestamptz,
    metric_at timestamptz NOT NULL,
    scan_mode text,
    new_events bigint, files bigint, pending bigint, failed bigint, new_quarantines bigint,
    partial_measurement boolean, added_events bigint, session_bytes bigint, trace_bytes bigint,
    rechecked_bytes bigint, session_files bigint, trace_files bigint,
    total_us bigint, prepare_us bigint, recheck_us bigint, extract_us bigint,
    load_us bigint, verify_us bigint,
    worker_cpu_us bigint, worker_elapsed_ms bigint, worker_peak_bytes bigint,
    eligible boolean GENERATED ALWAYS AS (coalesce(
      scan_mode='changes' AND committed_at IS NOT NULL AND added_events>0
      AND pending=0 AND failed=0 AND new_quarantines=0
      AND partial_measurement=false AND total_us IS NOT NULL,false)) STORED,
    CHECK (metric_at=coalesce(committed_at,observed_at)),
    CHECK (least(total_us,prepare_us,recheck_us,extract_us,load_us,verify_us,
        session_bytes,trace_bytes,rechecked_bytes,worker_cpu_us,worker_elapsed_ms,
        worker_peak_bytes,added_events,new_events,files)>=0)
);
CREATE UNIQUE INDEX mart_known_run ON mart.collection_runs(run_id) WHERE run_id IS NOT NULL;
CREATE INDEX mart_run_time ON mart.collection_runs(metric_at);

CREATE TABLE mart.quality_daily (
    event_day date NOT NULL, day_zone text NOT NULL, day_status text NOT NULL
       CHECK (day_status IN ('not_checked','partial','checked','no_data')),
    table_name text, rule_name text,
    assessed bigint, errors bigint, deferred bigint, unverified bigint,
    occurred bigint, unresolved bigint, occurrence_total bigint, legacy boolean,
    CONSTRAINT quality_history_bounds CHECK (unresolved BETWEEN 0 AND occurred AND occurred<=occurrence_total),
    UNIQUE NULLS NOT DISTINCT(event_day,day_zone,table_name,rule_name),
    CHECK ((table_name IS NULL)=(rule_name IS NULL)),
    CHECK (errors BETWEEN 0 AND assessed AND deferred>=0 AND unverified>=0)
);
CREATE TABLE mart.resource_daily (
    metric_day date NOT NULL,
    program text NOT NULL CHECK(program IN ('Manager','Collector')),
    cpu_us numeric, elapsed_ms numeric, cpu_intervals bigint NOT NULL,
    memory_sum_bytes numeric, memory_samples bigint NOT NULL, memory_max_bytes bigint,
    PRIMARY KEY(metric_day,program),
    CHECK(cpu_us>=0 AND elapsed_ms>0 AND memory_sum_bytes>=0 AND memory_max_bytes>=0),
    CHECK ((cpu_intervals>0)=(cpu_us IS NOT NULL) AND (cpu_intervals>0)=(elapsed_ms IS NOT NULL)),
    CHECK ((memory_samples>0)=(memory_sum_bytes IS NOT NULL))
);
CREATE TABLE mart.storage_daily (
    metric_day date NOT NULL,
    location text NOT NULL CHECK(location IN ('database','trace','backup','free')),
    measured_at timestamptz NOT NULL, bytes bigint CHECK(bytes>=0),
    PRIMARY KEY(metric_day,location)
);

-- Technical state is separate from the five reporting tables. No messages or file paths.
CREATE TABLE mart_control.source_keys (
    kind text NOT NULL, source_id text NOT NULL, revision text NOT NULL,
    bucket timestamptz NOT NULL, through_day date,
    PRIMARY KEY(kind,source_id)
);
CREATE TABLE mart_control.refresh_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    origin text NOT NULL,
    began_at timestamptz NOT NULL, finished_at timestamptz NOT NULL,
    changed_keys integer NOT NULL, changed_hours integer NOT NULL, quality_days integer NOT NULL,
    resource_days integer NOT NULL, core_count integer NOT NULL CHECK(core_count>0),
    zone text NOT NULL
);
CREATE VIEW mart_control.quality_source AS
-- QUALITY_SOURCE
;

-- Reusable SQL for daily / calendar week / calendar month. Deliberately no averaging
-- of percentiles, rates or already-rounded summary statistics.
CREATE FUNCTION mart.performance(p_from date,p_until date,p_unit text DEFAULT 'day')
RETURNS TABLE(period_start date, metric text, n bigint, average numeric, median double precision,
              sample_sd numeric, p95 double precision)
LANGUAGE sql STABLE SET search_path = pg_catalog SET TimeZone = 'Asia/Seoul' AS $perf$
 SELECT date_trunc(p_unit,metric_at)::date, v.name, count(v.x), avg(v.x),
        percentile_cont(0.5) WITHIN GROUP (ORDER BY v.x),stddev_samp(v.x),
        percentile_cont(0.95) WITHIN GROUP (ORDER BY v.x)
 FROM mart.collection_runs CROSS JOIN LATERAL (VALUES
   ('total_ms',total_us/1000.0), ('prepare_ms',prepare_us/1000.0),
   ('recheck_ms',recheck_us/1000.0),('extract_ms',extract_us/1000.0),
   ('load_ms',load_us/1000.0),('verify_ms',verify_us/1000.0),
   ('new_bytes',session_bytes::numeric+trace_bytes),('files',files),
   ('events',added_events),('rechecked_bytes',rechecked_bytes)
 ) v(name,x)
 WHERE eligible AND metric_at>=p_from::timestamptz AND metric_at<p_until::timestamptz
   AND p_unit IN ('day','week','month')
 GROUP BY 1,2
$perf$;
CREATE FUNCTION mart.quality(p_from date,p_until date,p_unit text DEFAULT 'day')
RETURNS TABLE(period_start date, day_zone text, table_name text, rule_name text,
              total numeric, errors numeric, error_percent numeric, deferred numeric, unverified numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $quality$
 SELECT date_trunc(p_unit,q.event_day::timestamp)::date, q.day_zone,q.table_name,q.rule_name,
        sum(q.assessed),sum(q.errors),100.0*sum(q.errors)/nullif(sum(q.assessed),0),
        sum(q.deferred),sum(q.unverified)
 FROM mart.quality_daily q WHERE q.event_day>=p_from AND q.event_day<p_until
   AND q.table_name IS NOT NULL AND p_unit IN ('day','week','month')
 GROUP BY 1,2,3,4
$quality$;

CREATE FUNCTION mart.volume(p_from date,p_until date,p_unit text DEFAULT 'day')
RETURNS TABLE(period_start date, turns numeric, events numeric, measured_bytes numeric,
              added_runs numeric, measured_runs numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog SET TimeZone='Asia/Seoul' AS $v$
 SELECT date_trunc(p_unit,h.hour_start)::date,
   sum(h.turn_count) FILTER(WHERE h.batch_count>0),sum(h.event_count),
   sum(h.new_bytes),sum(h.added_runs),sum(h.measured_runs)
 FROM mart.collection_hourly h WHERE h.hour_start>=p_from::timestamptz AND h.hour_start<p_until::timestamptz
   AND p_unit IN ('day','week','month') GROUP BY 1
$v$;

CREATE FUNCTION mart.resources(p_from date,p_until date,p_unit text DEFAULT 'day')
RETURNS TABLE(period_start date, program text, cpu_percent numeric, average_bytes numeric,
              max_bytes bigint, intervals numeric, samples numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $r$
 WITH core AS (SELECT core_count n FROM mart_control.refresh_log ORDER BY id DESC LIMIT 1)
 SELECT date_trunc(p_unit,r.metric_day::timestamp)::date,r.program,
   100*sum(r.cpu_us)/nullif(sum(r.elapsed_ms)*1000*(SELECT n FROM core),0),
   sum(r.memory_sum_bytes)/nullif(sum(r.memory_samples),0),max(r.memory_max_bytes),
   sum(r.cpu_intervals),sum(r.memory_samples)
 FROM mart.resource_daily r WHERE r.metric_day>=p_from AND r.metric_day<p_until
   AND p_unit IN ('day','week','month') GROUP BY 1,2
$r$;

CREATE FUNCTION mart.storage(p_from date,p_until date,p_unit text DEFAULT 'day')
RETURNS TABLE(period_start date, location text, observed_at timestamptz, bytes bigint, change_bytes bigint)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $s$
 WITH points AS (
   SELECT date_trunc(p_unit,s.metric_day::timestamp)::date p,s.*
   FROM mart.storage_daily s WHERE s.metric_day>=p_from AND s.metric_day<p_until
   AND p_unit IN ('day','week','month')
 ), last_point AS (
   SELECT DISTINCT ON (p,location) * FROM points ORDER BY p,location,metric_day DESC
 )
 SELECT l.p,l.location,l.measured_at,l.bytes,l.bytes-prev.bytes FROM last_point l
 LEFT JOIN mart.storage_daily prev ON prev.metric_day=greatest(l.p,p_from)-1 AND prev.location=l.location
$s$;
