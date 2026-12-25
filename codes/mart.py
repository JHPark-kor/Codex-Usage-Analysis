"""Local mart commands. The caller never receives source text or credentials."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
CONFIGURED = os.environ.get('CODEX_USAGE_PIPELINE')
PIPELINE = (Path(CONFIGURED) if CONFIGURED else REPO / 'pipeline').resolve() / 'codes'
SQL = HERE / 'mart'
CORES = os.cpu_count() or 1

def pipeline_file(name):
    # Standalone copies must not import executable code from an unrelated neighbour.
    if not CONFIGURED and not (REPO / 'GLOSSARY.md').is_file():
        raise FileNotFoundError('실제 연동에는 CODEX_USAGE_PIPELINE으로 수집기 프로젝트 폴더를 지정하세요.')
    file = PIPELINE / name
    if not file.is_file():
        raise FileNotFoundError(f'수집 파이프라인이 필요합니다. CODEX_USAGE_PIPELINE에 수집기 프로젝트 폴더를 지정하세요. ({name})')
    return file

def ddl():
    daily = pipeline_file('08_quality_daily.sql').read_text(encoding='utf-8-sig').strip().removesuffix(';')
    schema = (SQL / 'schema.sql').read_text(encoding='utf8')
    return schema.replace('-- QUALITY_SOURCE', daily) + '\n' + (SQL / 'refresh.sql').read_text(encoding='utf8')

def upgrade():
    """Add quality history without rebuilding unrelated marts or refresh logs."""
    daily = pipeline_file('08_quality_daily.sql').read_text(encoding='utf-8-sig')
    refresh_sql = (SQL/'refresh.sql').read_text(encoding='utf8').replace(
        'CREATE FUNCTION mart_control.refresh_v1', 'CREATE OR REPLACE FUNCTION mart_control.refresh_v1')
    return """
ALTER TABLE mart.quality_daily ADD COLUMN IF NOT EXISTS occurred bigint,
 ADD COLUMN IF NOT EXISTS unresolved bigint, ADD COLUMN IF NOT EXISTS occurrence_total bigint,
 ADD COLUMN IF NOT EXISTS legacy boolean;
DO $bounds$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='mart.quality_daily'::regclass
    AND conname='quality_history_bounds') THEN
    ALTER TABLE mart.quality_daily ADD CONSTRAINT quality_history_bounds
      CHECK (unresolved BETWEEN 0 AND occurred AND occurred<=occurrence_total);
 END IF;
END $bounds$;
CREATE OR REPLACE VIEW mart_control.quality_source AS
""" + daily + '\n' + refresh_sql + '\nDELETE FROM mart.quality_daily;\n'

def execute(script, *, diagnostics=False, multiline=False):
    import importlib.util
    spec = importlib.util.spec_from_file_location('open_sql', pipeline_file('open_sql.py'))
    open_sql = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(open_sql)
    env = {k:v for k,v in os.environ.items() if not k.upper().startswith('PG')}
    env.update(PGHOSTADDR='127.0.0.1',PGCLIENTENCODING='UTF8',PGCONNECT_TIMEOUT='4',
               PGOPTIONS='-c search_path=pg_catalog -c client_min_messages=warning',
               PGPASSWORD=open_sql.project_login())
    cmd = [str(open_sql.bin_dir/'psql.exe'),'-X','-qAtw','-v','ON_ERROR_STOP=1',
           '-h','127.0.0.1','-p','5433','-U','codex_local','-d','codex_analytics']
    p = subprocess.run(cmd, env=env, input=script.encode(), capture_output=True, timeout=100)
    if p.returncode:
        if diagnostics:
            # Query errors can contain source data, even in the first line.
            print(f'psql exit code {p.returncode}',file=sys.stderr)
        raise RuntimeError('connection' if p.returncode==2 else 'query')
    if multiline:
        data, decoder, rows = p.stdout.decode('utf8').strip(), json.JSONDecoder(), []
        while data:
            value, end = decoder.raw_decode(data)
            rows.append(value)
            data = data[end:].lstrip()
        return rows
    return [json.loads(x) for x in p.stdout.splitlines() if x.strip()]

LOCK = """SET lock_timeout='8s';
SET statement_timeout='45s';
SELECT pg_advisory_lock(19031,8186);
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL TIME ZONE 'Asia/Seoul';
"""
def refresh(origin='manual'):
    if origin not in ('dashboard','manual','test','install'):
        raise ValueError('origin')
    return f"SELECT mart_control.refresh_v1('{origin}',{CORES});\n"

STATUS = """
SELECT json_build_object('runs',count(*),'eligible',count(*) FILTER (WHERE eligible),
  'measured',count(total_us),'hours',(SELECT count(*) FROM mart.collection_hourly),
  'turns',(SELECT sum(turn_count) FROM mart.collection_hourly),
  'events',(SELECT sum(event_count) FROM mart.collection_hourly),
  'measured_bytes',(SELECT sum(new_bytes) FROM mart.collection_hourly),
  'quality',(SELECT count(*) FROM mart.quality_daily),
  'resources',(SELECT count(*) FROM mart.resource_daily),
  'storage',(SELECT count(*) FROM mart.storage_daily),
  'cores',(SELECT core_count FROM mart_control.refresh_log ORDER BY id DESC LIMIT 1),
  'refreshed',(SELECT max(finished_at) FROM mart_control.refresh_log),
  'tables_bytes',(SELECT sum(pg_total_relation_size(oid)) FROM pg_class WHERE
       relkind='r' AND relnamespace='mart'::regnamespace),
  'control_bytes',(SELECT sum(pg_total_relation_size(oid)) FROM pg_class WHERE
       relkind='r' AND relnamespace='mart_control'::regnamespace)) FROM mart.collection_runs;
"""
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('command',choices=['preview','install','upgrade','upgrade-preview','refresh','status','verify','replay'])
    parser.add_argument('--diagnostics',action='store_true')
    options=parser.parse_args()
    op=options.command
    if op in ('preview','install','upgrade','upgrade-preview'):
        script=LOCK+(upgrade() if op.startswith('upgrade') else ddl())+refresh('install')+STATUS
        script+=(SQL/'verify.sql').read_text(encoding='utf8')
        if op.endswith('preview'):
            script+=refresh('test')+'ROLLBACK;'
        else:
            script+='COMMIT;'
    elif op=='status':
        script='BEGIN READ ONLY;'+STATUS+'COMMIT;'
    elif op=='refresh':
        script=LOCK+refresh()+'COMMIT;'
    else:
        script=LOCK+refresh()+STATUS+(SQL/'verify.sql').read_text(encoding='utf8')
        script+=('COMMIT;' if op=='verify' else refresh('test')+'ROLLBACK;')
    for row in execute(script,diagnostics=options.diagnostics):
        print(json.dumps(row, ensure_ascii=False))

if __name__=='__main__':
    try:
        main()
    except FileNotFoundError as e:
        print(str(e) if e.errno is None else '필요한 실행 파일이나 SQL 파일을 찾지 못했습니다.', file=sys.stderr)
        sys.exit(1)
    except (OSError,RuntimeError,ValueError,subprocess.SubprocessError):
        print('마트 작업 실패 · 연결, 기존 스키마 및 검증 결과를 확인하세요.',file=sys.stderr)
        sys.exit(1)
