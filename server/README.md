# CareLink API 서버

ONMAEK 앱 프로젝트에서 서버 코드와 필요한 공통 모듈을 분리했습니다. 이 폴더에는 독립 실행형 Node.js 서버와 모바일용 Supabase 함수가 있습니다. 루트의 웹 대시보드는 기본적으로 자체 가상 데이터를 사용합니다.

## Node.js 서버 실행

Node.js 24와 npm으로 저장소 루트에서 실행합니다.

```sh
cd server
npm ci
npm run check
npm test
npm run build
npm start
```

[상태 확인](http://127.0.0.1:3000/api/health) 주소에서 `ok`가 `true`인 응답을 확인합니다. 기본 수신 주소는 `127.0.0.1`이며, `PORT`로 포트를 바꿀 수 있습니다. 타입 검사, 테스트, 상태 확인은 데이터베이스 없이 실행할 수 있습니다.

| 코드 | 기능 |
| --- | --- |
| [src/routers.ts](src/routers.ts) | 계정, 세션, 담당자 조회, 생체신호, 기기와 알림을 위한 tRPC API |
| [src/bridge.ts](src/bridge.ts) | 기기 동기화 키 확인과 측정값 수신 |
| [src/alert-engine.ts](src/alert-engine.ts) 및 [src/monitor.ts](src/monitor.ts) | 설정 범위를 벗어난 측정값과 수집 지연 확인 |
| [src/push.ts](src/push.ts) | 선택적 Expo 푸시 발송 |
| [drizzle/](drizzle/) | MySQL 스키마와 변경 SQL |
| [tests/](tests/) | 교차 출처 요청, 세션, 기기 전송 권한 테스트 |

### 로컬 데이터 저장

별도의 빈 개발용 MySQL 데이터베이스에 [첫 번째 SQL](drizzle/0000_elite_eternals.sql)과 [두 번째 SQL](drizzle/0001_bent_sandman.sql)을 순서대로 적용합니다. [환경변수 예시](.env.example)를 `server/.env`로 복사하고 `DATABASE_URL`에 개발용 MySQL 접속 문자열을 설정합니다. 서버는 시작할 때 스키마를 자동 생성하지 않습니다.

가상 데이터가 필요할 때만 격리된 개발 환경에서 `CARELINK_SEED_DEMO=1`과 16자 이상의 별도 `SEED_PASSWORD`를 지정합니다. [가상 계정과 데이터 생성 코드](src/seed.ts)는 기존 계정이 있는 데이터베이스에 시연 계정을 추가하지 않습니다. 기본 설정에서는 자동 생성, 주기적 점검과 푸시 발송을 모두 끕니다.

### 동기화 API

`/api/trpc`의 `devices.rotateBridgeKey`에서 인증된 환자 역할의 계정으로 키를 발급합니다. `GET /api/bridge/ping`과 `POST /api/bridge/vitals`는 `x-sync-key` 또는 Bearer 인증이 필요합니다. 전송 본문은 한 건 또는 최대 50건의 `readings` 배열을 담은 JSON 객체입니다. 아래 예시는 가상 수치입니다.

```json
{"readings":[{"heartRate":74,"spo2":98}]}
```

[CSV 게이트웨이](../collector/ble_preview_uploader.py)는 Supabase REST API를 사용합니다. Node.js 동기화 API는 별도 클라이언트를 위한 경로입니다.

## 모바일용 Supabase

[supabase/functions](supabase/functions/)에 계정 관리(`manage-accounts`), 기기 연결(`bind-device`), 측정 기록 수신과 알림 평가(`ingest-vitals`) 코드가 있습니다. [모바일 SQL](supabase/migrations/)은 기존 참여자, 관리자, 담당자 배정, 기기, 측정 테이블에 프로필·체온·알림·푸시 토큰 테이블과 접근 정책을 추가합니다.

- 이 버전은 `carelink_assignments.caregiver_id`와 `carelink_admins`를 사용합니다. [웹용 SQL](../supabase/)과 기본 테이블 구조가 달라 서로 다른 프로젝트로 관리합니다.
- Edge Functions는 서버 환경의 `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`에 의존합니다. 각 함수가 사용자 세션과 권한을 확인합니다. 별도 서버 간 동기화에는 `CARELINK_SYNC_SECRET`을 사용합니다.
- Expo 발송은 해당 서버 환경에 `CARELINK_ENABLE_EXPO_PUSH=1`을 명시해야 활성화됩니다. 실제 계정, 토큰, 측정 기록이나 앱 화면은 포함되어 있지 않습니다.
