<p align="center">
  <img src="docs/images/app-icon.png" width="92" height="92" alt="Codex Usage Dashboard">
</p>

<h1 align="center">Codex Usage Dashboard</h1>

<p align="center">
  <strong>기록은 자동으로, 확인은 한눈에.</strong><br>
  나만의 Codex 데이터를 위한 대시보드
</p>

<p align="center">
  <a href="https://codex-usage-dashboard-demo.adored-berry-5172.chatgpt.site/"><img src="docs/images/live-demo.svg" alt="Live Demo" width="148" height="42"></a>
</p>

<p align="center">
  <a href="CHANGELOG.md#v050"><img src="docs/images/badge-version.svg" alt="Version v0.5.0"></a>
  <a href="docs/dashboard.md#실행"><img src="docs/images/badge-platform.svg" alt="Platform Windows"></a>
  <a href="docs/mart.md"><img src="docs/images/badge-database.svg" alt="Database PostgreSQL"></a>
  <a href="#대시보드-아키텍처"><img src="docs/images/badge-deployment.svg" alt="Deployment Local"></a>
  <a href="LICENSE"><img src="docs/images/badge-license.svg" alt="License MIT"></a>
  <a href="project/README.md#기술-스택"><img src="docs/images/badge-codex.svg" alt="Built with Codex"></a>
</p>

<br>

## Why Codex Usage Dashboard?

Codex Usage 데이터 수집 파이프라인을 통해 **나만의 AI 사용 기록을 로컬 환경에 수집하고 관리**하실 수 있습니다.

하지만, 데이터가 제대로 저장되고 있는지 확인하고 싶다면, 혹은 **수집 기능이 모르는 사이에 멈추거나 오류가 발생했다면** 어떻게 확인할 수 있을까요?

**Codex Usage Dashboard**는 **오늘의 수집 현황과 수집 과정에서 발생한 문제**를 한눈에 알려줍니다. 로그 파일을 직접 열거나 SQL을 작성하지 않고도 저장된 데이터의 품질을 점검하고, 오류 상황을 확인해 데이터가 망가지기 전 빠르게 조치를 취할 수 있도록 돕습니다.

대시보드를 구축하기 위한 전체 프로젝트 상세를 확인하시려면 [여기](project/README.md)를 클릭해 주세요.

![수집 현황 첫 화면. 오늘의 수집량, 마지막 수집 성공 시각, 확인이 필요한 문제와 최근 7일 추이](docs/images/overview.png)

> 모든 화면은 실제 대시보드에 가상 데이터를 적용한 예시입니다.

**실행 안내**　[내 PC에서 데모 실행](docs/dashboard.md#내-pc에서-데모-실행) · [Windows 앱 및 로컬 웹 실행](docs/dashboard.md#실행)

---

![Codex Usage Dashboard 주요 기능. 수집 현황, 성능 분석, 장애 추적, 실행 목록](docs/images/dashboard-features.png)

<br>

## 01. 수집 현황

수집 현황에서는 **매일 얼마나 저장됐는지**와 **저장된 기록에 오류가 있는지**를 함께 확인할 수 있습니다.

- **수집량** — 작업 수, 이벤트 수, 신규 데이터 용량의 최근 7일·30일 추이
- **데이터 품질** — 행 누락, 필수값 누락, 중복 저장, 잘못된 값, 기록 간 불일치의 발생 건수와 오류율

**오류 발생**에는 복구된 기록도 남습니다. **미해결**에는 아직 복구가 확인되지 않은 건수만 표시됩니다. 화면이 보이는 동안에는 1분마다 최신 검사 결과를 확인합니다.

![데이터 품질 화면. 날짜별 검사 상태와 항목별 전체 건수, 오류 발생, 오류율, 미해결 건수와 최근 7일 추이](docs/images/quality.png)

<br>

## 02. 성능 분석

데이터가 쌓일수록 수집에 걸리는 시간이 늘어날 수 있습니다. 원인을 바로 알기 어렵다면 대시보드에서 **수집 단계별 처리시간과 작업량**을 비교해 어느 단계에서 지연이 발생했는지 확인할 수 있습니다.

- **처리시간** — 탐색, 무결성 검증, 추출·변환, 적재, 검증·커밋의 단계별 소요시간
- **회당 작업량** — 신규 데이터 용량, 수집 파일 수, 수집 이벤트 수, 검증 데이터 용량
- **PC 자원** — 프로그램별 CPU·메모리 사용량, 저장 위치별 용량 변화, 디스크 여유 공간이 경고 기준에 도달하기까지의 예상 기간

아래 사례의 최근 7일 추이 그래프를 보면 무결성 검증 시간이 점차 늘고 있습니다. **검증 데이터 용량**도 함께 늘어난 것으로 보아, 수집기가 기존 데이터를 더 많이 읽느라 검증에 시간이 더 걸렸을 가능성이 있습니다.

![수집 처리시간과 회당 작업량. 최근 7일간 무결성 검증 시간과 검증 데이터 용량이 함께 증가한 예시](docs/images/performance.png)

<br>

## 03. 장애 추적

데이터 수집 중 오류가 발생했을 때 빠르게 조치하지 않으면 필요한 데이터를 제때 받아보지 못할 수 있습니다. 장애 추적 기능은 문제가 발생한 위치와 원인을 알려 사용자가 빠르게 조치할 수 있도록 돕습니다.

자동 복구 중인 문제와 직접 확인이 필요한 문제를 구분하고, **수집 재개와 복구 완료**를 따로 표시합니다. 수집이 다시 시작된 뒤에도 밀린 기록까지 처리됐는지 확인할 수 있습니다.

- **장애 상태** — 확인 필요, 복구 중, 일부 복구, 해결
- **처리 이력** — 발생 위치와 시각, 기록된 재시도 횟수, 수집 재개와 해결까지 걸린 시간
- **조치 안내** — 확인된 원인과 사용자가 점검할 항목

![장애 추적 화면. 기본 로그와 상세 기록의 연결이 지연된 건을 선택하면 발생 위치와 권장 조치가 표시됩니다.](docs/images/incident.png)

특정 날짜의 기록을 더 자세히 살펴보려면 **실행 목록**에서 날짜와 상태로 필터링하세요. [수집 실행 한 건의 상세 화면](docs/images/run-detail.png)에서 처리시간과 작업량을 확인할 수 있습니다.

<br>

## 기술 스택

| 영역 | 사용 기술 |
|---|---|
| 화면 | React · TypeScript · Vite |
| 시각화 | Apache ECharts |
| 데이터 조회 및 제어 | Rust · SQLx |
| 데이터베이스 | PostgreSQL |
| 실행 환경 | Tauri 2 기반 Windows 앱 · Axum 기반 로컬 웹 |

<br>

## 대시보드 아키텍처

Windows 앱과 로컬 웹은 같은 화면과 Rust 백엔드를 사용합니다. 백엔드는 PostgreSQL의 데이터 마트에서 수집 지표를, 운영 이력에서 장애 기록을 조회합니다. 수집 상태 확인과 일시정지·재개 요청은 Manager가 처리합니다.

![Codex Usage 구조도. Windows 앱과 로컬 웹이 백엔드를 통해 데이터 마트를 조회하고 Manager에 수집 제어를 요청하는 구조](docs/images/dashboard-architecture.png)

수집 프로그램은 대시보드와 독립적으로 실행됩니다. **대시보드를 닫아도 자동 수집과 Windows 장애 알림은 계속 작동합니다.**

<br>

## 소스코드 구성

<pre>Codex-Usage-Analysis/
├── <a href="README.md">README.md</a>            소개
├── <a href="LICENSE">LICENSE</a>              MIT 라이선스
├── <a href="CHANGELOG.md">CHANGELOG.md</a>         버전별 이력
├── <a href="project/">project/</a>             프로젝트 상세
├── <a href="src/">src/</a>                 프론트엔드
├── <a href="src-tauri/">src-tauri/</a>           백엔드 및 Windows 앱
├── <a href="codes/">codes/</a>               데이터 마트 및 SQL
│   └── <a href="codes/tests/">tests/</a>           데이터 마트 검증 및 조회 실험
├── <a href="tests/">tests/</a>               화면 및 제어 기능 테스트
├── <a href="docs/">docs/</a>                기술 문서 및 이미지
└── <a href="build-windows.ps1">build-windows.ps1</a>    Windows 설치 파일 빌드</pre>
