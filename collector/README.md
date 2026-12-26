# CareLink 신호 수집기

표준 BLE 기기에서 심박수와 산소포화도를 받아 로컬에 저장하고, 사전에 연결된 기기의 기록만 서버에 전송하는 코드입니다. 웹 데모와 독립적으로 동작합니다. 측정값은 검증 전 후보 데이터로 다룹니다.

## 장비 없이 확인하기

저장소 루트에서 실행합니다. Python 3.10 이상과 Node.js 24를 사용합니다. 아래 테스트는 인터넷, 웨어러블 기기, 로그인, 추가 패키지 설치가 필요 없습니다.

```sh
python3 -m unittest discover -s collector
python3 collector/ble_preview_uploader.py --self-test
node --test collector/ble/ble.web.test.mjs
```

[수집 흐름 테스트](test_ble.py)는 가상 기기에서 심박수·산소포화도 패킷을 전달하고 임시 CSV를 만듭니다. 권한과 기기 배정을 모의 응답으로 확인한 뒤 미리보기와 전송 요청을 비교합니다. 중복 기록, 배정 전 기록, 기기 불일치와 전송 권한이 없는 경우도 검사합니다.

## 소스와 적용 범위

| 파일 | 역할 |
| --- | --- |
| [ble/ble.web.ts](ble/ble.web.ts) | Web Bluetooth 선택창에서 고른 기기의 심박수 및 선택적 산소포화도 알림을 받습니다. |
| [ble/ble.native.ts](ble/ble.native.ts) | React Native와 `react-native-ble-plx`가 있는 앱에서 지정한 기기 ID로 연결합니다. 앱 빌드와 OS 권한이 필요합니다. |
| [collect_ble.py](collect_ble.py) | 공개본에 추가한 PC 예제입니다. 표준 GATT 알림을 받아 새 로컬 CSV를 만듭니다. |
| [ble_preview_uploader.py](ble_preview_uploader.py) | 기존 게이트웨이 코드를 환경변수로 구성합니다. 배정, 수집 시각, 값, 중복 여부를 확인해 Supabase로 보냅니다. |
| [Start-CareLink-Test.ps1](Start-CareLink-Test.ps1) | Windows에서 `-CsvPath`로 지정한 CSV를 미리 봅니다. `-Start`를 추가하면 확인 후 반복 전송합니다. |
| [mi_fitness.py](mi_fitness.py) | 선택적으로 Mi Fitness 클라우드의 산소포화도 기록을 동기화합니다. |

원본의 Windows 실행 안내에서 참조하는 밴드 저장 기록 추출·해석 스크립트 4개는 원본 저장소에 없었습니다. `carelink_auto_update.py`, `carelink_records_probe.py`, `carelink_download_records.py`, `carelink_decode_records_v2.py`가 해당됩니다. [copy_local_collector.py](copy_local_collector.py)와 업로더의 `--collect-script`는 이 파일을 별도로 보유한 환경에서만 쓰는 보조 기능입니다. 표준 BLE 예제는 연결 후 수신한 신호만 기록하며 기기 내부 이력을 복원하지 않습니다.

## PC에서 표준 BLE 수집하기

1. 본인이 사용 권한을 가진 기기에서 표준 심박수 알림 또는 산소포화도 알림을 켭니다. 운영체제에서 Bluetooth 접근을 허용합니다.
2. [환경변수 목록](.env.example)을 참고해 현재 프로세스에 `CARELINK_BLE_ADDRESS`와 `CARELINK_DEVICE_ID`를 설정합니다. 앞의 값은 OS에서 확인한 기기 주소 또는 UUID입니다. 뒤의 값은 주소 및 이름과 구분되는 가명 ID로 영문자나 숫자로 시작하는 1~64자의 영문자, 숫자, 밑줄, 하이픈을 사용합니다. Python은 설정 파일을 자동으로 읽지 않습니다.
3. Python 가상환경에서 아래 명령을 실행합니다. 저장소 밖의 사용자 전용 폴더에 새 CSV 경로를 지정합니다.

```sh
python3 -m pip install -r collector/requirements-ble.txt
python3 collector/collect_ble.py --seconds 60 --csv ~/carelink-session.csv
```

심박수는 `2A37`, 산소포화도는 `2A5E` 또는 `2A5F` 특성을 구독합니다. 기기가 제공하는 항목만 UTC 수신 시각으로 저장합니다. 기존 파일을 덮어쓰지 않고 서버로 자동 전송하지 않습니다. 기기별 전용 프로토콜이 필요한 밴드는 표준 알림을 제공하지 않을 수 있습니다.

## CSV 검증과 선택적 전송

CSV에는 `measured_at`(시간대 포함), `metric`(`heart_rate` 또는 `spo2`), `value`, `confidence`가 필요합니다. 표준 수집기는 `source=ble-gatt`와 `device_id`를 추가합니다. 출처 열이 없는 기존 형식은 밴드 저장 기록으로 처리합니다. 한 기기와 한 배정의 기록만 사용하세요.

별도 테스트 프로젝트의 `CARELINK_SUPABASE_URL`, `CARELINK_PUBLISHABLE_KEY`, `CARELINK_GATEWAY_ID`, `CARELINK_PARTICIPANT_ID` 및 수집 때 사용한 `CARELINK_DEVICE_ID`를 환경변수로 설정합니다. 서버에는 [기본 테이블과 접근 정책](../supabase/README.md)이 필요합니다. 업로더는 로그인과 권한 조회를 위해 설정한 서버에 접속합니다. 암호는 프롬프트에서 입력합니다.

```sh
python3 collector/ble_preview_uploader.py --csv ~/carelink-session.csv
```

기본 실행은 전송 대상 수와 제외된 수만 표시합니다. 직접 확인 후 `--write`를 추가하면 측정값과 게이트웨이 상태를 기록합니다. `--start`는 미리보기와 로컬 확인 후 주기적으로 전송합니다. 서버가 `ble-gatt` 출처를 허용하는지 먼저 확인하세요.

## 선택 사항인 Mi Fitness 동기화

착용자 한 명만 사용하는 전용 계정, Python 3.12 이상, [추가 의존성](requirements.txt)이 필요합니다. 비공식 클라이언트로 계정과 지역별 동작이 다를 수 있습니다. 전용 환경에서 `mifit login`으로 인증한 뒤 `python3 collector/mi_fitness.py --probe`로 최근 7일의 개별 기록 수만 확인할 수 있습니다. 이 조회는 클라우드에 접속합니다.

전송에는 별도의 PostgreSQL 연결 설정과 계정 및 기기 배정 정보가 필요합니다. `--once`로 한 번 기록하고 `--loop`로 15분마다 동기화합니다. 알림 연동은 서버에만 저장하는 URL과 동기화 비밀값을 모두 지정할 때 활성화됩니다.

실제 측정 파일, 세션, 기기 주소, 인증 정보는 저장소에 올리지 마세요.
