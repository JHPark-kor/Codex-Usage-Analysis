# Codex Usage Dashboard 사용 안내

[대시보드 소개](../README.md) · [내 기록 확인](#실행) · [화면별 안내](#화면) · [Trace 상태](#trace-상태)

## 데모

[**Live Demo**](https://codex-usage-dashboard-demo.adored-berry-5172.chatgpt.site/)에서는 설치나 로그인 없이 30일분의 예시 데이터를 확인할 수 있습니다. 일시정지와 재개는 예시 화면에만 적용됩니다.

### 내 PC에서 데모 실행

Node.js 24와 npm을 설치한 뒤 `package.json`이 있는 폴더에서 실행합니다.

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run demo
```

[로컬 데모](http://127.0.0.1:4173)를 열어 주세요. 종료하려면 터미널에서 `Ctrl+C`를 누릅니다.

<br>

## 실행

내 기록은 **Windows 앱**이나 **로컬 웹**에서 확인할 수 있습니다. 두 방식 모두 같은 Windows 계정에 대시보드 앱과 수집 파이프라인을 설치하고 [로컬 DB와 데이터 마트](mart.md#설치와-확인)를 준비해야 합니다.

| 실행 방식 | 시작 | 종료 |
|---|---|---|
| **Windows 앱** | 시작 메뉴의 **Codex Usage Dashboard** 또는 [Open_Dashboard.cmd](../Open_Dashboard.cmd) | 앱 창 닫기 |
| **로컬 웹** | [Open_Web.cmd](../Open_Web.cmd) 실행 후 [브라우저에서 열기](http://127.0.0.1:4178) | 콘솔에서 `Enter` 입력 |

**대시보드를 닫아도 수집은 계속됩니다.** 화면에서 **일시정지**를 선택하면 DB 적재가 멈춥니다. 실행 중인 Codex는 이때도 Trace 파일에 작업 기록을 남길 수 있습니다.

<details>
<summary>실행 환경 및 연결 설정</summary>

- **앱** — Windows x64와 WebView2가 필요합니다. 로컬 웹은 Python으로 설치된 앱을 실행합니다.
- **데이터 조회** — PostgreSQL의 `codex_analytics` DB에 `codex_local` 계정으로 연결합니다. 주소는 `127.0.0.1:5433`입니다.
- **수집 제어** — 수집을 관리하는 프로그램인 Manager가 일시정지와 재개를 처리합니다. 인증 정보와 설정은 각 PC의 Windows 계정에서 준비합니다.

</details>

<br>

## 화면

| 화면 | 확인할 내용 |
|---|---|
| **수집 현황** | 작업 수·이벤트 수·신규 데이터 용량의 7일·30일 추이, 날짜별 품질 검사 결과 |
| **성능 분석** | 수집 단계별 처리시간과 회당 작업량, CPU·메모리 사용량, 저장 공간 변화 |
| **장애 추적** | 장애 원인과 발생 위치, 재시도 횟수, 수집 재개 및 복구 완료 시각, 조치 방법 |
| **실행 목록** | 날짜와 상태별 수집·검사·자원 측정·장애 이력, 개별 기록의 상세 내역과 CSV 다운로드 |

화면을 열거나 **새로고침**하면 집계값을 갱신합니다. 화면이 보이는 동안에는 **수집 상태와 장애 이력**을 1분마다 다시 확인합니다.

<details>
<summary>대기 중이거나 검사 결과가 비어 있을 때</summary>

- **자동 대기** 중에는 Manager가 원본을 다시 확인합니다. **장기 대기** 알림을 받으면 장애 추적에서 조치 방법을 확인해 주세요.
- **확인 필요**에는 격리된 기록과 결측이 확정된 기록도 포함됩니다. **일부 복구**는 원본별 복구 완료 여부가 아직 불분명한 상태입니다.
- **미검사·부분 검사**로 표시된 날은 오류 건수를 비교하기 전에 검사 범위를 확인해 주세요.

</details>

<br>

## Trace 상태

Trace는 Codex의 작업 과정을 담은 파일입니다. **기록 확인**은 파일에 새 내용이 추가됐다는 뜻입니다. 수집기가 DB에 저장한 결과는 **실행 목록**에서 확인합니다.

| 화면 표시 | 의미 |
|---|---|
| **기록 확인** | 파일이 생성되거나 크기가 늘었습니다. 마지막으로 변화를 확인한 시각을 한국 시간으로 표시합니다. |
| **기록 확인 대기** | 전용 실행기로 앱을 열었지만 아직 새 기록을 확인하지 못했습니다. |
| **앱 미실행** | 앱이 종료됐거나 Manager가 실행을 감지하기 전입니다. |
| **전용 실행 미확인** | 현재 앱과 전용 실행 기록이 일치하지 않습니다. 일반 아이콘으로 열었을 수 있습니다. |
| **확인 불가 · 미설정** | Manager의 작동 상태나 Trace 설정을 확인해 주세요. |
| **새 실행 중지 · 새 실행 차단** | 사용자 설정 또는 안전장치로 다음 전용 실행을 제한한 상태입니다. |

<br>

## 개발 및 검증

<details>
<summary>빌드와 테스트 명령어</summary>

[로컬 데모](#내-pc에서-데모-실행)와 같은 방법으로 의존성을 설치합니다.

| 명령어 | 용도 |
|---|---|
| `npm run dev` | [예시 데이터](../src/demo.ts)로 개발 화면 실행 |
| `npm test` | Edge에서 PC·모바일 너비로 네 화면과 모의 제어 검사 |
| `npm run build` | 실제 연동용 화면을 `dist/`에 빌드 |
| `./build-windows.ps1` | `outputs/releases/`에 Windows 설치 파일 생성 |

Windows 빌드에는 PowerShell 7.2 이상, Rust와 Windows 빌드 도구가 필요합니다. GNU 환경에서는 MinGW binutils와 GCC 전처리기를 준비하고 영문 경로를 사용합니다. 로컬 시험 설치본에는 코드 서명이 없습니다.

웹 빌드 후 [서버](../src-tauri/src/main.rs)의 요청 출처 검사 규칙을 확인합니다.

```powershell
cargo test --release --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol
```

[브라우저 연동 검사](../tests/browser.mjs)는 마트를 갱신하고 화면을 저장합니다. **별도 시험 환경**에서 `$app`에 앱 실행 파일, `$managerDir`에 Manager와 Collector 폴더 경로를 지정합니다.

```powershell
$env:DASHBOARD_ALLOW_INTEGRATION = "1"
npm run test:integration -- $app
python -B tests/control.py $app $managerDir
```

[수집 제어 검사](../tests/control.py)는 임시 Windows 프로필을 사용합니다. 화면 저장본과 CSV에는 개인 기록이 포함될 수 있어 공개하지 않습니다.

</details>

[조회 시간과 PC 자원 사용량 비교 실험](mart.md#공개용-비교-실험-재현)
