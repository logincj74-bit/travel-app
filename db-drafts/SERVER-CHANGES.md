# 서버 변경 기록과 복구 방법

운영 Supabase 프로젝트: `uuyqhqeautyfveprfjxb`
앱은 테이블을 직접 읽지 않고 `public.travel_*` 서버 함수(RPC)만 호출한다. 데이터는 `travel_shared` 스키마에 있다.

이 문서는 v0.6.45에서 처음 만들었다. 이후 서버를 바꾸는 버전은 반드시 이 문서의 표와 변경 이력에 한 줄씩 추가하고, 실제 실행한 SQL을 `db-drafts/`에 함께 커밋한다.

## 1. 앱이 호출하는 서버 함수와 SQL 기록 상태 (v0.6.44 기준)

| 서버 함수 | 호출하는 파일 | 저장소 SQL | 비고 |
|---|---|---|---|
| `travel_trip_completion` | groups.js, shared.js | `trip-completion.sql` | |
| `travel_group_completion` | groups.js | `group-completion.sql` | |
| `travel_group_workspace` | groups.js | `group-workspace.sql` | |
| `travel_settlement_sms_allowed` | shared.js | `settlement-sms-phone.sql` | |
| `travel_settlement_sms_phone` | settlement-sms.js | `settlement-sms-phone.sql` | |
| `travel_trip_cover` | shared.js | **없음** | v0.6.37 운영 적용. 테이블 `travel_shared.trip_covers` |
| `travel_trip_period` | shared.js | **없음** | v0.6.40 운영 적용. 테이블 `travel_shared.trip_periods` |
| `travel_shared_action` | groups.js | **없음** | 공동 여행 생성·초대·승인 등 |
| `travel_group_action` | groups.js | **없음** | 모임 생성·초대·승인 등 |
| `travel_group_notifications` | group-notifications.js, account-native.js | **없음** | 알림·채팅 접속 상태 |
| `travel_member_directory` | app.js, groups.js, account-native.js | **없음** | 회원 프로필·목록 |
| `travel_operator` | app.js, operator.js, welcome-manager.js, account-native.js | **없음** | 운영자 권한 확인 |
| `travel_collection_action` | collection-manager.js | **없음** | 보관함·휴지통 |

앱에서 직접 부르지 않지만 저장소에 SQL이 있는 것:
- `travel_record_trash` (`record-trash.sql`, `claim-trash.sql`): 기록 휴지통.
- `travel_shared.group_expenses_action` (`claim-sender-visibility.sql`): 모임 경비 청구 처리.

**판정: 13개 중 8개 함수의 정의가 저장소에 없다.** 지금 상태로는 이 8개를 저장소만으로 복구하거나 다시 만들 수 없다.

## 2. 저장소에 없는 서버 정의를 기록하는 방법 (읽기 전용)

1. Supabase 대시보드 → SQL Editor에서 `db-drafts/EXPORT-SERVER-DEFINITIONS.sql` 전체를 실행한다.
   - SELECT만 쓰고, 데이터 행은 읽지 않으며, 시스템 카탈로그의 정의만 조회한다. 서버를 바꾸지 않는다.
   - 로컬 PostgreSQL 16에서 `default_transaction_read_only = on` 상태로 실행해 오류 없이 결과가 나오는 것을 확인했다(v0.6.45). 운영 Supabase에서는 아직 실행하지 않았다.
2. 결과를 CSV로 내려받아 개발자에게 전달한다.
3. 개발자는 CSV를 바탕으로 함수별 `db-drafts/<이름>.sql`을 만들고, 위 표의 "없음"을 채운다.
   - 운영에 다시 실행하지 않는다. 기록용이다.
   - 정의에 비밀 키나 개인 정보가 섞여 있으면 커밋 전에 지운다.

## 3. v0.6.37, v0.6.40 서버 변경 요약 (인계 문서와 앱 코드에서 확인한 범위)

### v0.6.37 공동 여행 대표 사진
- 테이블 `travel_shared.trip_covers`: RLS 사용, 클라이언트 직접 권한 없음.
- 함수 `public.travel_trip_cover(input jsonb)`: authenticated만 실행.
  - 입력: `{ action: 'get' | 'save' | 'delete', trip: <uuid>, photo?: 'data:image/jpeg;base64,...' }`
  - 출력: `{ photo, owner }`. `owner`가 true면 앱이 사진 촬영·변경·삭제 버튼을 보여 준다.
  - 서버 조건(인계 문서 기준): 로그인 세션 확인, 여행 또는 모임 구성원만 읽기, 보관되지 않은 여행만, 수정은 여행장만.
  - 사진은 앱에서 720px JPEG로 압축하고 1MB를 넘으면 보내지 않는다.
- 운영 적용 이름: migration `shared_trip_cover_photo`.

### v0.6.40 공동 여행 기간
- 테이블 `travel_shared.trip_periods`: RLS 사용, 직접 접근과 anon 실행 차단.
- 함수 `public.travel_trip_period(input jsonb)`: authenticated만 실행.
  - 입력: `{ action: 'get' | 'save', trip: <uuid>, start?: 'YYYY-MM-DD', end?: 'YYYY-MM-DD' }`
  - 출력: `{ start, end, owner }`
  - 수정은 여행장(모임장)만, 승인 회원은 읽기.
  - 기존 `trips.planned_end`(자동 보관용 종료일)와는 독립적이다.

## 4. 복구 방법

- **앱만 문제일 때:** 이전 버전 커밋으로 `main`을 되돌리는 커밋(`git revert`)을 만들어 push한다. 강제 push는 하지 않는다. 서버는 그대로 둔다.
- **v0.6.37 대표 사진 기능을 서버에서 끄려면:** `revoke execute on function public.travel_trip_cover(jsonb) from authenticated;`
  - 앱은 대표 사진을 못 불러와도 기본 배경으로 표시된다.
  - 저장된 사진은 `trip_covers`에 그대로 남는다.
  - 다시 켜려면 `grant execute ... to authenticated;`를 실행한다.
- **v0.6.40 여행 기간 기능을 서버에서 끄려면:** `revoke execute on function public.travel_trip_period(jsonb) from authenticated;`
  - 앱은 기존 일정 추정 날짜 표시로 돌아간다.
  - 저장된 기간은 `trip_periods`에 남는다.
- **테이블을 지우는 복구(`drop table`)는 하지 않는다.** 회원의 사진·기간 데이터가 사라진다.
- 함수 정의 자체를 되돌리거나 다시 만들어야 하면, 2번 절차로 정의를 먼저 기록해 두어야 한다.

## 5. 변경 이력

| 버전 | 서버 변경 | 저장소 SQL |
|---|---|---|
| v0.6.37 | `trip_covers` 테이블, `travel_trip_cover` 함수 추가 | 없음 (2번 절차로 기록 필요) |
| v0.6.40 | `trip_periods` 테이블, `travel_trip_period` 함수 추가 | 없음 (2번 절차로 기록 필요) |
| v0.6.45 | 서버 변경 없음. 정의 내보내기 SQL과 이 문서 추가 | `EXPORT-SERVER-DEFINITIONS.sql` |
| v0.6.46 | 서버 변경 없음 (로그인 화면 사진 8장 추가) | 없음 |
| v0.6.47 | 서버 변경 없음 (앱 아이콘을 위치 핀 풍경 그림으로 교체) | 없음 |
| v0.6.48 | 서버 변경 없음 (내 여행 아래로 함께 여행 · 길동무 메뉴 정리. 기존 조회 함수 `travel_shared_action`(list), `travel_trip_completion`(list)을 홈에서도 읽음) | 없음 |
| v0.6.49 | 서버 변경 없음 (함께 여행 · 길동무 · 계정 · 운영 화면 어두운 화면 자동 전환) | 없음 |
| v0.6.50 | 서버 변경 없음 (함께 여행 화면이 기존 `travel_group_action`(list)을, 길동무 화면이 기존 `travel_shared_action`(list)을 추가로 읽어 모임 이름표와 개수 표시. 2분 캐시) | 없음 |

| v0.6.51 | 서버 변경 없음 (README 현행화 및 인계 기준 정리) | 없음 |

| v0.6.52 | 서버 변경 없음. 기존 조회 병렬화 및 중복 요청 감소, 화면 렌더링 최적화 | 없음 |

| v0.6.53 | 서버 변경 없음. 동일 화면의 보관 여행 선택 시 다시 렌더링 | 없음 |
