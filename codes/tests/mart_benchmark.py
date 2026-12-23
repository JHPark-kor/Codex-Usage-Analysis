"""Paired warm-cache checks. Local, same snapshot, no persisted writes."""
from pathlib import Path
from statistics import median
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import mart

OLD = """
WITH t AS (
 SELECT batch_id,count(*) AS n FROM raw.turns t WHERE NOT EXISTS (
 SELECT FROM analytics.excluded_threads x WHERE x.thread_id=t.thread_id) GROUP BY batch_id
)
SELECT b.completed_at::date d,sum(coalesce(t.n,0)) turns,sum((record_counts->>'events')::bigint) events
 FROM raw.ingestion_batches b LEFT JOIN t USING(batch_id)
 WHERE b.status IN ('completed','partial') AND b.source='codex_incremental'
 AND b.completed_at >= (current_date-29)::timestamptz AND b.completed_at<(current_date+1)::timestamptz
 GROUP BY 1 ORDER BY 1"""
NEW = """
SELECT hour_start::date d,sum(turn_count) turns,sum(event_count) events FROM mart.collection_hourly
 WHERE batch_count>0 AND hour_start >= (current_date-29)::timestamptz
 AND hour_start<(current_date+1)::timestamptz GROUP BY 1 ORDER BY 1"""

def daily_results():
    # "d" is a date column in both queries. Aggregate the whole record explicitly.
    return "".join(f"SELECT json_agg(day_row.* ORDER BY day_row.d) FROM ({q}) day_row;"
                   for q in (OLD, NEW))

def compare():
    prefix = mart.LOCK+mart.refresh('test')
    query = daily_results()
    plans = [i for r in range(11) for i in ([0,1] if r%2==0 else [1,0])]
    query += ''.join("EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) "+[OLD,NEW][i]+";" for i in plans)
    script=prefix+query+mart.refresh('test')*5+"ROLLBACK;"
    # EXPLAIN emits one multi-line JSON array per query.
    rows=mart.execute(script,multiline=True)
    if len(rows)!=3+len(plans)+5: raise AssertionError('incomplete experiment')
    if not rows[1] or rows[1]!=rows[2]: raise AssertionError('benchmark query empty or mismatch')
    def measure(i):
        return median(x[0]['Execution Time'] for typ,x in zip(plans[2:],rows[5:-5],strict=True) if typ==i)
    times=rows[-5:]
    if any(x['keys'] for x in times): raise AssertionError('snapshot changed')
    print(dict(days=len(rows[1] or []),pairs=10,source_ms=measure(0),mart_ms=measure(1),
               no_changes_ms=median(x['ms'] for x in times),delta=rows[0]))
if __name__=='__main__':
    compare()
