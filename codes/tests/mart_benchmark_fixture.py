"""Reproduce the dashboard README comparison in a disposable PostgreSQL cluster.

Default: dashboard-only benchmark with PostgreSQL tools on PATH.
Pass a codex-ingest binary to also exercise the integrated refresh function.
"""
import json
import sys
import tempfile
from pathlib import Path
from statistics import median

from mart_benchmark import NEW, OLD, daily_results, mart

from isolated_pg import temporary_postgres


def need(value, message):
    if not value:
        raise AssertionError(message)


# 30 days, 8 hours per day and 12 completed batches per hour. Vary the
# number of turns and events so a shifted day cannot pass on totals alone.
SEED = """
CREATE TEMP TABLE fixture ON COMMIT DROP AS
SELECT i, i / 96 AS day_no, lpad(to_hex(i + 1), 32, '0')::uuid AS batch_id,
       (current_date - 29 + i / 96 + time '09:00') AT TIME ZONE 'Asia/Seoul'
          + (i % 96) * interval '5 minutes' AS at_time
FROM generate_series(0, 2879) AS g(i);

INSERT INTO raw.ingestion_batches
    (batch_id,source,period_start,period_end,completed_at,status,source_count,record_counts,schema_version)
SELECT batch_id,'codex_incremental',at_time,at_time,at_time,'completed',1,
       jsonb_build_object('events',1 + (i * 7) % 20),'fixture' FROM fixture;
INSERT INTO raw.threads (thread_id,batch_id)
SELECT 'fixture-' || day_no,batch_id FROM fixture WHERE i % 96 = 0;
INSERT INTO raw.turns (thread_id,turn_id,batch_id)
SELECT 'fixture-' || day_no,'turn-' || i,batch_id FROM fixture
WHERE (i % 96) % (3 + day_no % 3) = 0;
ANALYZE raw.ingestion_batches;
ANALYZE raw.turns;
ANALYZE analytics.excluded_threads;
"""


def hourly_fixture():
    # Exercise the production aggregation on minimal source columns. Fail closed
    # if the SQL no longer has exactly one matching aggregation.
    sql = (mart.SQL / 'refresh.sql').read_text(encoding='utf8')
    start = 'INSERT INTO mart.collection_hourly'
    end = 'FROM counts FULL JOIN sizes USING(h);'
    need(sql.count(start) == sql.count(end) == 1, 'review hourly SQL boundaries')
    aggregation = sql[sql.index(start):sql.index(end) + len(end)]
    return """
CREATE TEMP TABLE cu_hours AS
SELECT DISTINCT date_trunc('hour',completed_at) AS h FROM raw.ingestion_batches;
""" + aggregation + "SELECT '{}'::json;"


def compare(db, *, integrated):
    queries = (OLD, NEW)
    # Check equal results, warm up both paths once, then balance which runs first.
    order = [arm for pair in range(10) for arm in ((0, 1) if pair % 2 == 0 else (1, 0))]
    tests = daily_results()
    tests += "".join("EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) " + queries[i] + ";"
                     for i in [0, 1, *order])
    output = db(mart.LOCK + SEED + (mart.refresh("test") if integrated else hourly_fixture())
                + "ANALYZE mart.collection_hourly;" + tests + "ROLLBACK;")
    decoder = json.JSONDecoder()
    rows = []
    while output:
        value, end = decoder.raw_decode(output)
        rows.append(value)
        output = output[end:].lstrip()
    need(len(rows) == 5 + len(order), "incomplete experiment")
    need(rows[1] == rows[2] and len(rows[1] or []) == 30, "daily counts do not match")
    need(sum(day["turns"] for day in rows[1]) == 760, "unexpected turn count")
    need(sum(day["events"] for day in rows[1]) == 30240, "unexpected event count")
    samples = [[], []]
    for arm, plan in zip(order, rows[5:], strict=True):
        samples[arm].append(plan[0]["Execution Time"])
    raw, summary = map(median, samples)
    need(min(raw, summary) > 0, "timer resolution too low")
    print(json.dumps(dict(mode='integrated' if integrated else 'standalone', days=30, pairs=10, source_ms=raw, mart_ms=summary,
                          reduction_pct=100 * (1 - summary / raw), samples_ms=samples)))


def main():
    if len(sys.argv) == 1:
        with temporary_postgres() as db:
            schema = (mart.SQL / 'schema.sql').read_text(encoding='utf8')
            base, marker, _ = schema.partition('CREATE TABLE mart.quality_daily')
            need(marker, 'review schema boundary')
            db(base + """
CREATE SCHEMA raw;
CREATE SCHEMA analytics;
CREATE TABLE raw.ingestion_batches(batch_id uuid PRIMARY KEY,source text,period_start timestamptz,
    period_end timestamptz,completed_at timestamptz,status text,source_count int,record_counts jsonb,schema_version text);
CREATE TABLE raw.threads(thread_id text PRIMARY KEY,batch_id uuid);
CREATE TABLE raw.turns(thread_id text,turn_id text,batch_id uuid,PRIMARY KEY(thread_id,turn_id));
CREATE TABLE analytics.excluded_threads(thread_id text PRIMARY KEY);
""")
            compare(db, integrated=False)
        return
    if len(sys.argv) != 2:
        raise SystemExit('usage: mart_benchmark_fixture.py [codex-ingest.exe]')
    mart.pipeline_file('tests/phase5_smoke.py')
    sys.path.insert(0,str(mart.PIPELINE/'tests'))
    from phase5_smoke import sandbox
    binary = Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="mart-compare-") as tmp:
        with sandbox(binary, Path(tmp).resolve()) as (cli, db):
            cli("ops-setup")
            db(mart.LOCK + mart.ddl() + "COMMIT;")
            compare(db, integrated=True)

if __name__ == "__main__":
    try:
        main()
    except FileNotFoundError as error:
        raise SystemExit(str(error) if error.errno is None else '실행 파일이나 SQL 파일을 확인하세요.') from None
