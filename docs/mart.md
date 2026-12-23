# 수집 현황 데이터 마트

[사용 안내](dashboard.md) · [테이블 관계도](mart-erd.md) · [테이블 정의 및 집계 SQL](../codes/mart/schema.sql)

수집 기록이 쌓여도 대시보드를 빠르게 조회할 수 있도록 **자주 사용하는 데이터를 미리 집계**했습니다. 집계 결과는 PostgreSQL의 `mart`에 저장합니다.

## 설계

하루 수집량은 시간별 수집량을 더해 구할 수 있습니다. 처리시간의 중앙값을 구하려면 수집 실행별 기록이 필요합니다. 따라서 **지표의 계산 방식에 따라 저장 단위**를 다르게 정했습니다.

| 테이블 | 한 행의 기준 | 저장하는 데이터 |
|---|---|---|
| `collection_hourly` | 1시간 | 작업 수, 이벤트 수, 신규 데이터 용량 |
| `collection_runs` | 수집 실행 1회 | 단계별 처리시간, 작업량, 실행 결과 |
| `quality_daily` | 발생일·시간대·테이블·검사 항목 | 검사 상태, 전체 건수, 오류·보류·미확인 건수 |
| `resource_daily` | 하루·프로그램 | CPU 사용시간, 측정시간, 메모리 사용량 |
| `storage_daily` | 하루·저장 위치 | DB·Trace·백업 용량과 디스크 여유 공간의 마지막 측정값 |

대화 본문, 도구 명령어, 파일 경로는 데이터 마트에 복사하지 않습니다.

<br>

## 갱신 관리

대시보드를 열거나 새로고침할 때, 또는 정기 품질 검사 결과를 저장한 뒤 마트를 갱신합니다.

1. **변경 확인** — 원본 목록과 직전 반영 기록을 대조해 추가·수정·삭제된 항목을 찾습니다.
2. **재집계** — 영향을 받은 시간대와 날짜만 다시 계산합니다.
3. **저장** — 집계값과 갱신 이력을 함께 저장합니다. 갱신에 실패하면 이전 집계값을 유지합니다.

예를 들어 어제 수집한 기록에서 중복 작업 한 건을 오늘 제거했다면 **어제의 작업 수가 한 건 줄어듭니다.** 갱신 이력에는 오늘 처리한 시각이 남습니다.

<details>
<summary>변경 여부를 확인하는 방법</summary>

| `mart_control` | 역할 |
|---|---|
| `source_keys` | 원본 종류와 ID별로 마지막 반영 상태를 저장합니다. 행 버전(`xmin`), 작업 수, 집계 시각 등을 비교합니다. |
| `refresh_log` | 갱신에 성공한 시각과 사유, 변경 건수, 재집계 범위를 기록합니다. |
| `quality_source` | 검사 범위별 최신 결과를 발생일 기준으로 조회하는 뷰입니다. |

[갱신 SQL](../codes/mart/refresh.sql)은 원본 목록 전체를 대조하므로 이력이 늘면 변경을 찾는 시간도 늘어날 수 있습니다. 갱신 요청이 겹치면 순서대로 처리합니다.

</details>

<br>

## 기간별 계산

한국 시각 기준으로 **시작일은 포함하고 종료일은 제외**합니다. 주간 집계는 월요일, 월간 집계는 매월 1일부터 시작합니다.

| 지표 | 계산 기준 |
|---|---|
| **수집량** | 시간별 작업 수·이벤트 수·신규 용량의 합계 |
| **처리시간** | 정상 수집의 실행별 처리시간으로 계산한 평균·중앙값·표본 표준편차·P95 |
| **오류율** | 같은 테이블·검사 항목의 오류 건수 합계 ÷ 전체 건수 합계 × 100 |
| **CPU 사용률** | CPU 사용시간 합계 ÷ (측정시간 합계 × 논리 CPU 수) × 100 |
| **저장 공간 증감** | 기간 내 마지막 측정값 − 시작 전날의 마지막 측정값 |

<details>
<summary>집계 대상과 월별 조회 예시</summary>

- **수집량** — 완료·부분 완료된 증분 수집만 집계합니다. 과거 로그 일괄 적재는 제외하며, 채팅방 제외 설정은 작업 수에만 적용합니다. 신규 용량은 새 이벤트가 있고 기본 로그와 Trace 용량을 모두 측정한 실행만 합산합니다.
- **성능** — 변경 파일에서 새 이벤트를 적재한 실행만 비교합니다. 대기·실패·신규 격리·부분 측정이 있거나 완료 시각과 전체 처리시간 중 하나라도 빠진 실행은 제외합니다.
- **품질** — 보류·미확인은 전체 건수에서 제외합니다. 전체가 0건이면 오류율을 표시하지 않습니다.
- **자원** — Manager를 다시 시작하거나 2시간 이상 측정이 끊기면 해당 구간은 CPU 계산에서 뺍니다. 메모리는 Manager의 시점별 사용량과 Collector의 실행별 최대 사용량을 집계합니다.
- **저장 공간** — 시작 전날의 측정값이 없으면 증감량을 표시하지 않습니다.

아래 쿼리는 2026년 1~3월의 수집 처리시간(ms)을 월별로 요약합니다.

```sql
SELECT *
FROM mart.performance(DATE '2026-01-01', DATE '2026-04-01', 'month')
WHERE metric = 'total_ms'
ORDER BY period_start;
```

</details>

<br>

## 설치와 확인

실제 기록을 조회하려면 **수집 파이프라인과 로컬 DB**를 먼저 준비해 주세요. 데모에서는 이 과정이 필요하지 않습니다.

<details>
<summary>최초 설치와 기존 마트 확인</summary>

대시보드 폴더에서 수집기 프로젝트의 경로를 지정합니다. [설치 프로그램](../codes/mart.py)이 해당 폴더의 `codes/open_sql.py`를 실행하므로 신뢰할 수 있는 경로를 사용합니다.

```powershell
$env:CODEX_USAGE_PIPELINE = (Resolve-Path ../pipeline).Path
```

**처음 설치할 때**는 `preview`로 먼저 점검합니다. 변경 사항은 `install`을 실행해야 저장됩니다.

```powershell
python -B -X utf8 codes/mart.py preview
python -B -X utf8 codes/mart.py install
```

**이미 설치했다면** 아래 명령으로 상태를 확인하거나 갱신할 수 있습니다.

| 명령어 | 동작 |
|---|---|
| `python -B -X utf8 codes/mart.py status` | 집계 현황과 마지막 갱신 시각 조회 |
| `python -B -X utf8 codes/mart.py refresh` | 변경 구간 갱신 |
| `python -B -X utf8 codes/mart.py verify` | 갱신 후 [원본과 다섯 테이블을 대조](../codes/mart/verify.sql)하고 일치할 때만 저장 |

</details>

<br>

## 공개용 비교 실험 재현

[프로젝트 상세](../project/README.md#06-실험-및-테스트)에서 두 실험의 설계와 결과를 확인할 수 있습니다.

<details>
<summary>실험 A. 원본과 데이터 마트의 조회 시간 비교</summary>

**대시보드 소스만으로 재현할 수 있습니다.** Python 3.14와 PostgreSQL 18을 설치하고, 두 프로그램의 실행 경로를 `PATH`에 등록합니다.

```powershell
python -B -X utf8 codes/tests/mart_benchmark_fixture.py
```

[실험 코드](../codes/tests/mart_benchmark_fixture.py)는 임시 DB에 30일분의 합성 데이터(적재 배치 2,880건)를 만듭니다. 일별 작업 수와 이벤트 수가 일치하는지 확인한 뒤 각 쿼리를 한 번 예비 실행하고, 순서를 바꿔 가며 10회씩 측정합니다.

**SQL 실행시간 중앙값**을 비교하며 마트 갱신과 화면 표시 시간은 제외합니다. 종료 시 임시 DB를 삭제합니다.

수집기 프로젝트가 있다면 명령 끝에 `codex-ingest.exe` 경로를 추가해 전체 갱신 과정도 시험할 수 있습니다. [통합 검증](../codes/tests/mart_test.py)에도 같은 경로를 전달합니다.

</details>

<details>
<summary>실험 B. 수집 상태 확인 기능 도입 전후의 PC 자원 사용량 비교</summary>

**수집기 프로젝트가 필요합니다.** [수집기 경로](#설치와-확인)를 설정하고 `$collector`에 Collector, `$before`와 `$after`에 변경 전후 Manager 실행 파일 경로를 지정합니다.

```powershell
1..3 | ForEach-Object {
    python -B -X utf8 "$env:CODEX_USAGE_PIPELINE/codes/tests/trace_activity.py" $collector $before $after --files 8 --rounds 42
    if ($LASTEXITCODE) { throw 'Manager 비교 중단' }
}
```

임시 환경에서 DB 적재를 멈추고 파일 8개에 각각 42회씩 기록합니다. 각 조건에서 **CPU 사용률**(`cpu_percent_machine`)과 **최대 메모리**(`peak_KiB`)를 3회 측정해 평균을 비교합니다.

</details>
