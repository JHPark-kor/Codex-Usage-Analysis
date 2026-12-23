# 수집 현황 데이터 마트 ERD

[설계와 검증](mart.md) · [테이블 정의](../codes/mart/schema.sql) · [집계 로직](../codes/mart/refresh.sql)

점선은 집계할 때의 논리적 연결이다. 날짜가 같은 두 집계표를 그대로 조인하면 행이 늘어나므로 각각 필요한 단위까지 먼저 집계한다. 원천과 마트 사이에 외래 키를 강제하지 않는다.

## 수집량과 실행 성능

```mermaid
erDiagram
    RAW_BATCHES ||--o{ RAW_TURNS : "batch_id"
    RAW_BATCHES }o..o| COLLECTION_HOURLY : "완료 시각으로 묶음"
    OPS_EVENTS ||..o| COLLECTION_RUNS : "sync_sample"
    COLLECTION_RUNS }o..o| COLLECTION_HOURLY : "신규 바이트"
    RAW_BATCHES {
        uuid batch_id PK
        timestamptz completed_at
        jsonb record_counts
    }
    RAW_TURNS {
        text thread_id PK
        text turn_id PK
        uuid batch_id FK
    }
    OPS_EVENTS {
        text event_id PK
        bigint at_ms
        text kind
    }
    COLLECTION_RUNS {
        text event_id PK
        text run_id UK
        timestamptz metric_at
        bigint total_us
        bigint added_events
        boolean eligible
    }
    COLLECTION_HOURLY {
        timestamptz hour_start PK
        bigint batch_count
        bigint turn_count
        bigint event_count
        numeric new_bytes
        bigint measured_runs
    }
```

## 품질과 운영 자원

```mermaid
erDiagram
    QUALITY_RUNS ||--o{ AUDIT_SLICES : "최신 범위"
    QUALITY_RUNS ||--o{ QUALITY_RESULTS : "검사 내역"
    AUDIT_SLICES |o..o{ QUALITY_RESULTS : "run_id와 scope_hash"
    QUALITY_RESULTS }o..o| QUALITY_SOURCE : "범위별 최신 결과"
    QUALITY_SOURCE ||..o| QUALITY_DAILY : "발생일과 규칙"
    OPS_EVENTS }o..o| RESOURCE_DAILY : "Manager 측정"
    COLLECTION_RUNS }o..o| RESOURCE_DAILY : "Collector 측정"
    OPS_EVENTS }o..o{ STORAGE_DAILY : "위치별 마지막 관측"
    QUALITY_DAILY {
        date event_day
        text day_zone
        text table_name
        text rule_name
        text day_status
        bigint assessed
        bigint errors
    }
    RESOURCE_DAILY {
        date metric_day PK
        text program PK
        numeric cpu_us
        numeric elapsed_ms
        numeric memory_sum_bytes
        bigint memory_samples
        bigint memory_max_bytes
    }
    STORAGE_DAILY {
        date metric_day PK
        text location PK
        timestamptz measured_at
        bigint bytes
    }
```

품질 표의 유일 키는 발생일·시간대·테이블·검사 항목이다. 검사 내역이 없는 날짜는 테이블과 항목을 비우고 상태만 남긴다. 재검사하면 같은 범위의 최신 결과만 반영한다.

`QUALITY_SOURCE`는 [`mart_control.quality_source` 뷰](mart.md#갱신-관리)다. `ops.audit_slices`와 `ops.quality_results`는 `run_id`와 `scope_hash`가 모두 일치해야 한다.

별도 관리 표 `mart_control.source_keys`는 종류와 원천 ID를 키로 변경 여부와 영향 시점을 관리한다. `mart_control.refresh_log`는 성공한 실행마다 갱신 사유·시각·영향 범위·논리 CPU 수를 기록한다.
