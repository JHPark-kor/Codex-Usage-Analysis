# 데이터 마트 테이블 관계도(ERD)

[데이터 마트 설계](mart.md) · [테이블 정의](../codes/mart/schema.sql) · [집계 SQL](../codes/mart/refresh.sql)

대시보드에 사용하는 **다섯 개 테이블**과 원본 기록의 관계를 정리했습니다. **실선**은 ID로 연결된 관계를, **점선**은 집계에 사용하는 관계를 나타냅니다.

<br>

## 01. 수집량과 처리시간

한 번의 수집에서 데이터를 세 번에 나눠 저장해도 **신규 용량은 한 번만** 집계합니다. 작업 수와 이벤트 수는 적재 단위로, 용량은 수집 실행 단위로 계산한 뒤 시간별로 합산합니다.

```mermaid
erDiagram
    turns }o--|| ingestion_batches : "batch_id"
    ingestion_batches }o..o| collection_hourly : "작업 수와 이벤트 수"
    events ||..o| collection_runs : "수집 실행 기록"
    collection_runs }o..o| collection_hourly : "신규 데이터 용량"
    collection_runs {
        text event_id PK
        timestamptz metric_at
        bigint total_us
        boolean eligible
    }
    collection_hourly {
        timestamptz hour_start PK
        bigint turn_count
        bigint event_count
        numeric new_bytes
    }
```

<br>

## 02. 데이터 품질

어제 작성한 메시지를 오늘 검사하면 결과는 **어제의 품질 지표**에 반영됩니다. 같은 범위를 다시 검사하면 발생 이력을 유지하고 미해결 건수를 갱신합니다.

```mermaid
erDiagram
    quality_runs ||--o{ audit_slices : "검사 범위"
    quality_runs ||--o{ quality_results : "항목별 결과"
    quality_runs ||--o{ quality_issues : "최초와 마지막 탐지"
    audit_slices ||--o{ quality_issues : "범위"
    quality_issues }o..o| quality_daily : "발생과 미해결"
    audit_slices }o..o{ quality_daily : "기록 발생일"
    quality_results }o..o| quality_daily : "전체 건수와 오류 건수"
    quality_daily {
        date event_day
        text day_zone
        text table_name
        text rule_name
        bigint assessed
        bigint errors
        bigint occurrence_total
        bigint occurred
        bigint unresolved
        boolean legacy
    }
```

검사 범위와 결과는 **검사 ID**(`run_id`)와 **범위 식별값**(`scope_hash`)이 모두 일치할 때 연결합니다. [검사 결과 조회용 뷰](mart.md#갱신-관리)인 `quality_source`를 통해 집계하며, 검사 내역이 없는 날짜에는 상태만 남깁니다.

<br>

## 03. PC 자원과 저장 공간

**CPU와 메모리**는 프로그램별로 집계하고, **저장 공간**은 위치별로 하루의 마지막 측정값을 보관합니다.

```mermaid
erDiagram
    events }o..o| resource_daily : "Manager"
    collection_runs }o..o| resource_daily : "Collector"
    events }o..o{ storage_daily : "위치별 마지막 측정값"
    resource_daily {
        date metric_day PK
        text program PK
        numeric cpu_us
        bigint memory_max_bytes
    }
    storage_daily {
        date metric_day PK
        text location PK
        timestamptz measured_at
        bigint bytes
    }
```

예를 들어 하루에 프로그램 2개와 저장 위치 4개를 측정했다면 날짜만으로 두 표를 연결할 때 8행이 만들어집니다. 중복을 피하려면 **두 표를 각각 하루 단위로 요약한 뒤** 비교합니다.
