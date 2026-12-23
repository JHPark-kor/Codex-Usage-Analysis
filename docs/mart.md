# 수집 현황 데이터 마트

[ERD](mart-erd.md) · [테이블과 집계 함수](../codes/mart/schema.sql) · [자동 갱신](../codes/mart/refresh.sql) · [원본 대조](../codes/mart/verify.sql)

## 설계

기존 PostgreSQL의 `mart`에 대시보드가 사용할 숫자를 보관한다. 대화 본문과 도구 명령, 파일 경로는 복사하지 않는다.

| 테이블 | 한 행 | 원천과 선정 근거 |
|---|---|---|
| collection_hourly | 한 시간 | 적재가 완료되거나 일부 완료된 증분 배치의 이벤트 수와 해당 배치에 처음 등록된 작업 수. 배치와 실행을 각각 집계해 여러 배치가 포함된 실행의 용량이 중복되지 않게 한다. |
| collection_runs | 수집 실행 한 번 | 운영 기록 중 sync_sample. 전체와 5단계의 시간, 신규·검증 용량, 파일·이벤트 수, 결과를 함께 둔다. 중앙값과 P95 계산에 개별 관측값이 필요하다. |
| quality_daily | 발생일·시간대·테이블·검사 항목 | 검사 시각과 발생일을 분리한다. 검사 범위별 최신 결과를 사용하며 미검사·부분 검사·데이터 없음 상태도 남긴다. |
| resource_daily | 하루와 프로그램 | CPU 사용시간·경과시간, 메모리 합계·횟수·최댓값을 보관한다. Manager는 관측값, Collector는 실행별 최대 메모리 기준이다. |
| storage_daily | 하루와 저장 위치 | DB·Trace·백업·여유 공간의 마지막 관측값과 시각을 남긴다. 빠진 값은 비워 둔다. |

작업 수에서 제외 채팅방을 뺀다. 이벤트 수와 용량은 운영 부담을 나타내는 전체 수집 기록이다. 실행별 신규 용량은 두 출처의 크기가 모두 측정된 경우만 포함한다. 예전 이력 보완 배치와 운영 시작 전의 측정되지 않은 값은 별개다.

## 갱신 관리

`mart_control`은 집계할 날짜와 재계산 범위를 결정한다.

| 객체 | 저장·조회 기준 |
|---|---|
| `source_keys` 표 | `kind, source_id`별 마지막 반영 상태다. 행 버전(`xmin` 등)과 작업 수 등으로 만든 `revision`, 집계 시점 `bucket`, 적용 종료일 `through_day`를 이번 원천 목록과 전체 외부 조인해 추가·변경·삭제를 찾는다. 행별 변경 이력은 누적하지 않는다. |
| `refresh_log` 표 | 갱신이 성공할 때마다 사유·시작 및 종료 시각·변경된 키와 시간대 수·재계산한 날짜 수·논리 CPU 수·시간대를 남긴다. 실패한 트랜잭션은 이 표에 남지 않는다. |
| `quality_source` 뷰 | 수집 파이프라인의 날짜별 검사 결과를 조회하는 창구다. 적용할 검사 범위를 골라 `quality_daily`를 만들며 원본 본문은 복사하지 않는다. |

## 갱신 절차

1. 독립 검사를 활성화하면 Manager가 설정 시간대 기준 0시 10분에 독립 품질 검사를 요청한다. PC가 꺼져 있었다면 다음 실행 가능 시점에 누락 기간을 검사한다.
2. 수집기가 검사 결과를 먼저 저장한다. 이후 별도의 트랜잭션에서 마트를 갱신한다. 대시보드를 열거나 직접 새로고침할 때도 같은 함수를 호출한다.
3. 갱신 요청이 겹치면 먼저 시작한 요청을 기다린 뒤 새 조회 시점을 정한다. 운영 이력의 키와 행 버전, 배치별 작업 수, 검사 범위를 대조한다. 이 비교 비용은 이력이 늘면 증가할 수 있다.
4. 변경된 시간·날짜만 교체한다. 늦게 들어온 자정 직전의 자원 측정은 다음 날의 CPU 계산에도 반영한다. 마트와 변경 기준, 완료 이력은 한 번에 저장한다.
5. 갱신이 실패하면 직전 마트를 유지한다. 다음 실행에서 미반영된 검사 결과를 확인하거나 화면을 열어 다시 시도한다. DB 자체를 읽을 수 없으면 이전 화면의 시각을 확인한다.

## 기간별 계산

한국 시간으로 시작일을 포함하고 종료일은 제외한다. 주는 월요일, 월은 1일부터 시작한다. 같은 기간을 지정해도 해당 기간의 일부만 측정됐다면 기록된 범위만 계산된다.

| 함수 | 계산 방법 |
|---|---|
| volume | 시간별 작업·이벤트 및 측정된 신규 용량의 합. 용량 측정 가능 횟수도 제공 |
| performance | 정상 변경 수집 중 새 이벤트가 있고 대기·실패·신규 격리·부분 측정이 없는 실행. 항목별 결측을 빼고 평균·중앙값·표본 표준편차·P95 계산 |
| quality | 같은 테이블·항목의 오류 수 합계 ÷ 해당 전체 수 합계. 보류·미확인은 별도. 분모가 0이면 비율 미표시 |
| resources | CPU 시간 합계 ÷ (관측 시간 합계 × 논리 CPU 수). 같은 PC의 코어 수가 일정하다고 가정한다. Manager 재시작과 2시간 이상 공백은 연결하지 않으며 구간은 종료일에 귀속 |
| storage | 기간 내 마지막 관측과 기간 시작 전날 마지막 관측을 비교. 기준일이 없으면 증가량 미표시 |

```sql
SELECT * FROM mart.performance(DATE '2026-01-01', DATE '2026-04-01', 'month')
WHERE metric='total_ms' ORDER BY period_start;
```

## 설치와 확인

실제 연동에만 필요한 절차다. 수집기가 만든 로컬 DB와 운영 테이블을 준비한 후 대시보드 폴더에서 실행한다. 아래 예시의 `../pipeline`은 수집기 프로젝트 폴더다. 다른 위치에 두었다면 신뢰할 수 있는 해당 폴더로 경로를 바꾼다. Python 명령은 이 폴더의 `codes/open_sql.py`를 실행하며 설치에는 `codes/08_quality_daily.sql`도 사용한다. 이미 마트가 설치돼 있으면 `status`부터 실행한다.

```powershell
$env:CODEX_USAGE_PIPELINE = (Resolve-Path ../pipeline).Path
python -B -X utf8 codes/mart.py preview
python -B -X utf8 codes/mart.py install
python -B -X utf8 codes/mart.py status
python -B -X utf8 codes/mart.py refresh
python -B -X utf8 codes/mart.py verify
```

`preview`는 설치와 검증 후 되돌린다. `verify`는 갱신하고 같은 시점의 원천과 다섯 표를 대조해 일치할 때만 확정한다. 품질은 기존 일별 조회식과 비교하므로 검사 규칙 자체의 오류는 별도 합성 시험으로 확인한다.

[임시 DB 통합 시험](../codes/tests/mart_test.py)은 월말·재검사·이전 날짜 보완·재시작·실패·동시 실행을 재현한다. [성능 비교](../codes/tests/mart_benchmark.py)는 같은 시점의 일별 작업·이벤트 수를 대조한 후 조회 순서를 바꿔 각 10회 측정하고 되돌린다.

### 공개용 비교 실험 재현

#### 실험 A · 원본 조회와 데이터 마트 조회

[합성 데이터 실험](../codes/tests/mart_benchmark_fixture.py)은 임시 PostgreSQL에 30일간의 적재 배치 2,880건을 만든다. 두 쿼리가 날짜별 작업 수와 이벤트 수를 동일하게 반환해야 측정 결과를 출력한다. 각 쿼리를 한 번씩 예비 실행한 뒤 순서를 번갈아 바꾸며 10회씩 실행한다. 비교값은 PostgreSQL의 SQL 실행시간 중앙값이다. 마트 갱신, 네트워크 전송, 화면 렌더링 시간은 제외한다.

Python 3.14와 PostgreSQL 18의 `bin` 폴더를 PATH에 등록한 뒤 대시보드 폴더에서 실행한다. 임시 서버는 임의의 로컬 포트와 일회용 계정을 사용하며 종료 시 삭제된다. 단독 실험에서는 최소한의 원본 테이블과 실제 시간별 집계 SQL을 사용한다.

```powershell
python -B -X utf8 codes/tests/mart_benchmark_fixture.py
```

수집기 프로젝트를 함께 준비했다면 위 명령의 마지막 인수로 `codex-ingest.exe` 경로를 전달해 전체 마트 갱신 절차를 포함할 수 있다. [통합 검증](../codes/tests/mart_test.py)도 같은 인수를 받는다. 두 경우 모두 수집기의 `codes/tests/phase5_smoke.py`를 사용한다.

#### 실험 B · 수집 상태 확인에 따른 PC 자원 사용량

이 실험은 수집기 프로젝트의 Manager 변경을 비교한다. 해당 프로젝트의 시험 코드와 Collector, 변경 전후의 Manager 실행 파일이 필요하다. 대시보드 소스만으로는 재현할 수 없다.

위의 `CODEX_USAGE_PIPELINE`을 지정하고 `$collector`, `$before`, `$after`에 각각 Collector, 변경 전과 변경 후 Manager 실행 파일 경로를 지정한다. 아래 명령은 임시 환경에서 DB 적재를 일시정지한 채 시험용 파일 8개에 각 42회 기록한다.

```powershell
1..3 | ForEach-Object {
    python -B -X utf8 "$env:CODEX_USAGE_PIPELINE/codes/tests/trace_activity.py" $collector $before $after --files 8 --rounds 42
    if ($LASTEXITCODE) { throw 'Manager 비교 중단' }
}
```

각 회차의 `before manager`와 `after manager`에서 `cpu_percent_machine`과 `peak_KiB`를 읽어 조건별로 3회 평균을 비교한다. 두 실험 모두 PC와 실행 시점에 따라 측정값이 달라질 수 있다.
