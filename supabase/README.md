# 웹 대시보드용 Supabase

웹 프로젝트에 기록된 PostgreSQL 변경분과 알림 처리용 Edge Functions입니다. 이 폴더의 SQL은 기존 CareLink 스키마를 확장합니다. 초기 테이블과 권한 정의 일부는 원본 저장소에 없어 빈 데이터베이스에서 이 파일만으로 전체 서버를 구축할 수 없습니다. [웹 시연](../README.md)과 [수집기 테스트](../collector/)는 이 설정 없이 실행됩니다.

## 처리 흐름

1. [CSV 게이트웨이](../collector/ble_preview_uploader.py)는 Supabase Auth로 로그인하고 `carelink_gateway_access`, `carelink_devices`, `carelink_device_bindings`에서 접근 권한과 기기 배정을 확인합니다.
2. 전송을 켜면 게이트웨이는 `band_measurements`에 측정값을 기록하고 `carelink_gateway_status`를 갱신합니다. 기기, 측정 항목, 측정 시각, 값 조합의 유일 제약과 서버 측 접근 정책이 필요합니다.
3. [SQL 변경분](migrations/)은 심박수 상한, 연속 수집 누락, 알림 조건, 푸시 재확인, PC 소리 확인과 제한 시간 조회 기능을 구현합니다. 기간과 대상을 설정하지 않으면 임시 조회는 기본적으로 닫혀 있습니다.
4. [웹 푸시 함수](functions/carelink-mobile-push/index.ts)와 [이메일 함수](functions/carelink-timer/index.ts)는 데이터베이스에서 일회용 작업 티켓을 검증한 뒤 알림을 처리합니다. [웹 API 코드](../src/api.js)는 권한에 따라 측정값과 알림 상태를 조회합니다.

## 서버 연동 전 확인

- 기존 알림 설정, 참여자, 기기, 담당자 배정, 수집 상태, 배터리·착용 기록, 측정값 테이블과 비공개 스키마가 필요합니다. 첫 두 변경분은 `carelink_share_private.snapshot(text)`의 기존 정의를 검사하고 수정합니다. [모바일용 SQL](../server/supabase/)은 배정 및 알림 구조가 달라 별도로 다룹니다.
- 서버에서만 Supabase Vault, `pg_net`, `pg_cron`과 비공개 작업 함수를 구성합니다. 운영 프로젝트 주소 및 이메일별 권한 예외는 공개본에서 제외했습니다. SQL 실행 시 예약 작업과 트리거가 등록되므로 사전 검토가 필요합니다.
- Vault의 `carelink_project_url`은 작업 함수가 배포된 별도 프로젝트 주소입니다. 이메일 연동에는 `carelink_timer_key`, `carelink_timer_from`과 테스트용 수신자 설정 `carelink_timer_test_recipient`를 사용합니다. 웹 푸시 키 초기화는 관리자가 함수 설정을 마친 후 별도로 실행합니다.
- Edge Functions의 `CARELINK_APP_URL`에는 알림에 사용할 HTTPS 웹 주소를 지정합니다. [예시](functions/.env.example)에는 실제 값을 넣지 않았습니다. 서버 전용 키, 측정 데이터 및 권한 설정을 프런트엔드에 넣지 마세요.
