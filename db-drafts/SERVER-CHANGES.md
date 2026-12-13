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
| `travel_trip_cover` | shared.js | `server-definitions/travel_trip_cover.sql` | v0.6.37 운영 적용. 테이블 `travel_shared.trip_covers` |
| `travel_trip_period` | shared.js | `server-definitions/travel_trip_period.sql` | v0.6.40 운영 적용. 테이블 `travel_shared.trip_periods` |
| `travel_shared_action` | groups.js | `server-definitions/travel_shared_action.sql` | 공동 여행 생성·초대·승인 등 |
| `travel_group_action` | groups.js | `server-definitions/travel_group_action.sql` | 모임 생성·초대·승인 등 |
| `travel_group_notifications` | group-notifications.js, account-native.js | `server-definitions/travel_group_notifications.sql` | 알림·채팅 접속 상태 |
| `travel_member_directory` | app.js, groups.js, account-native.js | `server-definitions/travel_member_directory.sql` | 회원 프로필·목록 |
| `travel_operator` | app.js, operator.js, welcome-manager.js, account-native.js | `server-definitions/travel_operator.sql` | 운영자 권한 확인 |
| `travel_collection_action` | collection-manager.js | `server-definitions/travel_collection_action.sql` | 보관함·휴지통 |
| `travel_invite_member_search` | member-invite.js | `invite-member-sms.sql` | v0.6.55, **운영 적용됨** (migration `invite_member_sms_v0655`) |
| `travel_invite_member_prepare_sms` | member-invite.js | `invite-member-sms.sql` | v0.6.55, **운영 적용됨** (migration `invite_member_sms_v0655`) |
| `travel_invite_contact_consent` | account-native.js | `invite-member-sms.sql` | v0.6.55, **운영 적용됨** (migration `invite_member_sms_v0655`) |
| `travel_trip_direct_invite` | member-invite.js(shared.js 경유), shared.js, app.js | `trip-direct-invite.sql` | v0.6.60, **작성만 함, 운영 미적용**. 함께 여행 앱 내부 초대. 테이블 `travel_shared.direct_trip_invites` |
| `travel_personal_backup` | personal-sync.js(app.js 경유) | `personal-backup.sql` | v0.6.72, **운영 적용됨** (migration `personal_backup_v0672`, 2026-12-09 KST). 개인 여행·세줄일기 서버 자동 백업. 표 `travel_shared.personal_backups`. v0.6.83 `diary-photo-storage.sql`로 교체됨: 일기 사진을 Storage 경로·해시로 기록, 예전 base64는 `legacy_body`에 보관 |
| `travel_password_recovery` | password-admin.js·recovery-inbox.js(operator.html), app.js(마이 건수), account-native.js(로그아웃 시 알림 해제) | `password-recovery.sql` | v0.6.77·v0.6.78, **작성만 함, 운영 미적용**. 운영자 전용 회원 찾기·복구 코드 발급·취소·이력 + (v0.6.78) 복구 요청 목록·미처리 건수·문자/공유/복사 기록·요청 종료·이 기기 알림 등록/해제. 표 `password_recovery_codes`, `password_attempts`, `password_recovery_requests`, `recovery_alert_devices` |
| `travel_password_service` | Edge Function `travel-password`(service_role 전용) | `password-recovery.sql` | v0.6.77·v0.6.78, **작성만 함, 운영 미적용**. 복구 코드 확인·사용, 실패 횟수 제한, 세션 종료 + (v0.6.78) 복구 요청 접수(request), 알림 대상(alert-targets)·결과(alert-result), 완료 기록(finish), 운영자 확인(operator-check). 앱(authenticated·anon)은 호출 불가 |
| `travel_central_admin_service` | Edge Function `travel-central-admin`(service_role 전용) | `central-admin.sql` | 이청 통합 관리자 인증, **작성만 함, 운영 미적용**. 중앙 원장 UUID↔Trip 운영자 연결(`central_admin_links`), 중앙 토큰 일회용 교환 기록(`central_admin_exchanges`), 운영자 세션 폐기(revoke). 앱(authenticated·anon)은 호출 불가 |
| `icheong_central_session` | `central-admin.js`(중앙 클라이언트, 계정 설정 화면) | icheong-edu `supabase/migrations/20261214120000_icheong_central_session.sql` | **Trip 서버가 아니라 중앙 인증 서버(atgduegsperebglquevq)의 함수**. ICHEONG ONE ID 계정 설정에서 관리자 이름·연결된 서비스 표시, Edge Function `travel-central-admin` 이 중앙 토큰 검증에 사용. Trip DB 에 만들지 않는다 |
| `icheong_sso_issue` | `icheong-sso.js`(이청닷컴 /sso/ 화면) | icheong-edu `supabase/migrations/20261215090000_icheong_sso.sql` | **중앙 인증 서버의 함수**. 자동 로그인(SSO) 60초 일회용 코드 발급 (PKCE challenge, 정확한 복귀 주소만). Trip DB 에 만들지 않는다 |
| `icheong_sso_bind` | `icheong-sso.js`(sso.html, 중앙 클라이언트) | icheong-edu `supabase/migrations/20261215090000_icheong_sso.sql` | **중앙 인증 서버의 함수**. SSO 로 만든 중앙 세션을 이청닷컴 세션의 기기 묶음에 등록. Trip DB 에 만들지 않는다 |
| `icheong_sso_logout` | `icheong-sso.js`(계정 설정 "이 기기에서 로그아웃") | icheong-edu `supabase/migrations/20261215090000_icheong_sso.sql` | **중앙 인증 서버의 함수**. 이 기기 묶음의 중앙 세션만 폐기 (다른 기기·일반 회원 영향 없음). Trip DB 에 만들지 않는다 |
| `travel_diary_photo` | shared.js(함께 여행·길동무 여행 공동 일기) | `diary-photo.sql` | v0.6.79, **작성만 함, 운영 미적용**. 공동 일기 대표 사진 상태(state: 바꿀·지울 수 있는지)와 그 날짜 사진 1장 삭제(delete). 권한: 사진 올린 사람 또는 여행장(기존 `travel_shared_action('photo')` 교체 규칙과 같음). 사진 저장·변경은 기존 `photo` 동작 사용 |
| `travel_recovery_push_settings` | Edge Function `travel-password`(service_role 전용) | `recovery-push-keys.sql` | v0.6.80, **작성만 함, 운영 미적용**. 기존 모임 알림 VAPID 키 쌍(`travel_shared.push_settings`의 public_key·private_key)을 읽기만. worker_token 제외. 앱(anon·authenticated, 운영자 포함) 실행 불가. Edge Function Secrets(VAPID_*) 대체 |
| `travel_photo` | photo-store.js(shared.js·app.js·groups.js) | `photo-storage.sql` | v0.6.82, **운영 적용 완료(photo_storage_v0682, ChatGPT 동시 저장 보완 포함)**. 사진 Storage 경로 조회·기록(trip-get, cover-set/delete, diary-set, me-get/set/delete). 버킷 `trip-photos`·`personal-photos`(비공개), storage.objects 정책(보기·올리기만), 표 `member_photos`·`retired_photo_objects`, 열 `photo_path`, 옛 앱 호환 트리거. 함수가 없으면 앱은 기존 base64 방식 |
| `travel_photo_storage_report` | (운영자 SQL 확인용, 앱에서 호출 안 함) | `photo-storage.sql`, `diary-photo-storage.sql` | v0.6.82, 운영자만. v0.6.83에서 세줄일기 사진 수(storage/base64/원본 보관) 추가·일기 파일을 '연결 안 됨'으로 세지 않음. Storage 파일 수·용량·연결 안 된 파일·정리 목록·남은 base64 수(읽기만) |

앱에서 직접 부르지 않지만 저장소에 SQL이 있는 것:
- `travel_record_trash` (`record-trash.sql`, `claim-trash.sql`): 기록 휴지통.
- `travel_shared.group_expenses_action` (`claim-sender-visibility.sql`): 모임 경비 청구 처리.

**2026-12-09 기록:** 누락 8개 중 8개 운영 함수 정의를 읽기 전용으로 기록했다. 스냅샷은 자동 재실행용 migration이 아니다. 8개 모두 기록 완료.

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

| v0.6.54 | 서버 변경 없음 | 없음 |

| v0.6.55 | **운영 적용됨** (migration `invite_member_sms_v0655`, ChatGPT 적용·v0.6.56과 함께 배포). `directory.sms_invitable` 컬럼(기본 false), `invite_sms_log` 테이블, 함수 `travel_invite_member_search` · `travel_invite_member_prepare_sms` · `travel_invite_contact_consent` 추가 | `invite-member-sms.sql` |

## 6. v0.6.55 회원 검색 · 문자 초대 (작성한 SQL과 적용 상태)

- **작성한 SQL:** `db-drafts/invite-member-sms.sql`
- **운영 적용 여부:** 적용됨. v0.6.57 인계 문서 기준으로 ChatGPT가 운영 프로젝트 `uuyqhqeautyfveprfjxb`에 migration `invite_member_sms_v0655`로 적용했다. 적용된 것: `public.travel_invite_member_search`, `public.travel_invite_member_prepare_sms`, `public.travel_invite_contact_consent`, `travel_shared.invite_owner_check`, `travel_shared.invite_target_open` (그리고 `directory.sms_invitable` 컬럼, `invite_sms_log` 테이블). 같은 SQL을 다시 적용하지 않는다. (Claude는 운영 서버에 직접 접근하지 않았으므로 이 상태는 인계 내용을 옮긴 것이다.)
- **검증:** 로컬 PostgreSQL 16에 `auth.users`, `auth.sessions`, `auth.uid()`, `auth.jwt()`와 `travel_shared` 테이블을 흉내 낸 스키마를 만들고 적용해 확인했다(운영 데이터 아님).
  - 실명·닉네임 정확히 일치만 찾음(부분 일치 안 됨), 하이픈 있는/없는 전화번호 정규화
  - 검색 비허용(`searchable=false`) 회원, 본인, 이미 참여한 회원, 여행장·모임장 제외
  - 휴지통(`archived_at`) 여행, 남의 여행·모임, 모임에 연결된 여행(`room` 있음)은 거부
  - 다른 세션 ID, 익명 사용자, `anon` 실행, `invite_sms_log` 직접 읽기 모두 거부
  - 검색 분당 12회(기존 `search_attempts` 칸 공유), 문자 준비 보내는 사람 1시간 20회 · 받는 사람 하루 5회
  - `sms_invitable` 동의가 없는 회원은 `prepare_sms`가 전체 번호를 주지 않음
- **동의 구조:** `searchable`(검색 허용)과 `sms_invitable`(문자 받는 사람 칸에 번호 넣기 허용)을 나눴다. 새 컬럼은 기본 false라서 기존 회원은 계정 화면에서 직접 켜기 전까지 이름 검색 결과에서 번호가 자동 입력되지 않는다. 전화번호로 찾은 경우 여행장이 이미 번호를 알고 입력했으므로 앱이 입력한 번호를 그대로 쓰고, 서버는 가린 번호만 돌려준다.
- **앱 동작:** 함수가 없으면(PGRST202 등) 새 검색 화면을 숨기고 기존 링크 초대만 보여 준다. 따라서 앱을 먼저 배포하고 SQL을 나중에 적용해도 된다.
- **적용 전 확인:** 운영의 `directory`, `trips`, `members`, `groups`, `group_members` 컬럼 이름이 SQL 머리말과 같은지 확인한다. `members`의 컬럼(`trip`, `member`)과 `group_members`의 컬럼(`room`, `member`)은 인계 문서 기준이다.
- **기능만 끄기(데이터 보존):** SQL 파일 끝의 `revoke execute ... from authenticated;` 3줄.
- **완전히 되돌리기:** SQL 파일 끝의 `drop ...` 문. 동의 값과 문자 준비 기록이 사라지므로 필요할 때만.
- **초대 토큰을 대상 계정에 묶는 기능:** 구현하지 않았다. `invites` 테이블과 `travel_shared_action`·`travel_group_action`의 정의가 저장소에 없어 기존 링크 초대를 깨지 않고 바꿀 수 없다. 대신 링크로 들어온 사람은 지금처럼 여행장·모임장 승인을 받아야 참여된다.

| v0.6.56 | 서버 변경 없음 (공통 메뉴 스와이프) | 없음 |

| v0.6.57 | 서버 변경 없음. 스와이프가 손가락을 따라 움직임, 시작 화면 깜빡임 제거, 운영자 상태 조회 5분 캐시(기존 함수 `travel_operator` 호출 횟수만 줄임) | 없음 |

| v0.6.58 | **작성만 함, 운영 미적용 (ChatGPT 적용 대상).** `directory.invite_consent_at timestamptz` 컬럼 추가(기본 null, 동의 질문에 답한 시각). `travel_invite_contact_consent` 본문 교체: get은 `searchable`, `answered`, `answered_at`를 더 돌려주고, set은 `searchable`(선택)을 함께 저장하며 시각을 기록. 검색과 번호 반환 규칙(검색 허용과 문자 초대 동의가 모두 필요)은 v0.6.55 그대로이며, `travel_invite_member_search`와 `travel_invite_member_prepare_sms`는 바꾸지 않음. 권한과 데이터 변경 없음. 되돌리기: `invite-member-sms.sql`의 consent 함수를 다시 실행(컬럼 삭제는 선택) | `invite-member-sms-v0658.sql` |

| v0.6.59 | 서버 변경 없음. 내가 아는 번호(연락처 선택·붙여넣기·직접 입력·전화번호 검색)로 초대 문자 보내기. 기존 `travel_invite_member_search`(by phone)만 추가로 호출하며, 등록 번호 반환(`prepare_sms`) 규칙은 그대로 | 없음 |

| v0.6.60 | **작성만 함, 운영 미적용 (ChatGPT 적용 대상).** 함께 여행 앱 내부 초대: 테이블 `travel_shared.direct_trip_invites`(trip, target, sender, created_at; 기본키 trip+target, RLS 켜고 직접 권한 없음)와 함수 `travel_trip_direct_invite`(invite·sent·cancel·inbox·accept·decline). 기존 v0.6.55 `invite_owner_check`·`invite_target_open` 재사용, 수락하면 `travel_shared.members`에 (trip, member, label) 추가. 모임 초대(`travel_member_directory`, `direct_group_invites`)와 기존 함수·표는 변경 없음. 앱은 함수가 없으면 앱 초대 버튼과 받은 여행 초대를 숨김 | `trip-direct-invite.sql` |


| v0.6.69 | 서버 변경 없음. 지난 여행(`past-trips.js`)은 기존 조회 함수 `travel_shared_action`(list), `travel_trip_completion`(list), `travel_group_action`(list), `travel_group_completion`(list)만 읽는다. 다시 시작·휴지통 이동은 기존 `travel_trip_completion`·`travel_group_completion`(reopen), `travel_collection_action`(move)을 기존 권한(여행장·모임장, 서버가 확인) 그대로 부른다. |

| v0.6.71 | 서버 변경 없음. 가입 시 Supabase Auth `signUp` 메타데이터에 `travel_terms_version`, `travel_terms_agreed_at`을 추가하고, 기존 회원은 `auth.updateUser`로 본인 메타데이터에 같은 값을 저장한다(SQL·함수 변경 없음). 탈퇴는 기존 `travel-self-delete` 그대로. |
| v0.6.72 | **운영 적용됨** (migration `personal_backup_v0672`). 개인 여행·세줄일기 서버 자동 백업: 표 `travel_shared.personal_backups`(owner, kind 'trips'·'diary', item, body jsonb, rev, saved_at, updated_at; 기본키 (owner, kind, item); RLS, 직접 권한 없음; auth.users 삭제 시 cascade) + 함수 `public.travel_personal_backup(input jsonb)`(status/get_trips/put_trips/get_diary/put_diary, 본인 기록만, authenticated만). 기존 표·함수·데이터·권한 변경 없음. 미적용이어도 앱은 기기 저장만 계속(오류 없음). 파일: `personal-backup.sql`, migration 이름 예 `personal_backup_v0672`. 로컬 PostgreSQL 16에서 권한·충돌(rev)·오래된 일기 덮어쓰기 방지·다른 회원 조회 차단·탈퇴 cascade 확인. |
| v0.6.73 | 서버 변경 없음. 생존 키트 나라 데이터(data.js), 메뉴 안내(menu-guide.js, 이 기기 localStorage `travel-menu-guide-v1`), 화면 이동 검사만 추가. |
| v0.6.74 | 서버 SQL 없음. 새 주소 `trip.icheong.com` 이사 안내만 추가. 전환 시 Supabase Auth URL Configuration(Site URL·Redirect URLs)에 `https://trip.icheong.com` 추가 필요(설정 변경, SQL 아님). |
| v0.6.77 | **작성만 함, 운영 미적용**. 비밀번호 변경·분실 복구. SQL `password-recovery.sql`(새 표 2개 + 함수 `travel_password_recovery`·`travel_password_service`, 기존 객체 변경 없음), 새 Edge Function `supabase/functions/travel-password`(--no-verify-jwt). 이메일 재설정은 Supabase Auth `resetPasswordForEmail`(Redirect URL·메일 템플릿·SMTP 설정 확인 필요, WORK-HANDOFF-0.6.77.md). |
| v0.6.78 | **작성만 함, 운영 미적용**. 비밀번호 복구 요청 → 운영자 푸시 → 요청에서 바로 발급 → 완료 기록. 같은 `password-recovery.sql`에 추가(새 표 2개 `password_recovery_requests`·`recovery_alert_devices`, 열 1개 `password_recovery_codes.password_set_at`, 내부 함수 `travel_shared.recovery_phone`, 두 함수 교체). v0.6.77을 이미 적용했어도 파일 전체를 다시 실행하면 된다. Edge Function `travel-password` 재배포 + 비밀 값 `VAPID_PUBLIC_KEY`·`VAPID_PRIVATE_KEY`(기존 `push_settings.public_key`와 짝). WORK-HANDOFF-0.6.78.md |
| v0.6.79 | **작성만 함, 운영 미적용**. 공동 일기 대표 사진 삭제·권한 상태. 새 함수 `public.travel_diary_photo(jsonb)` 1개(`diary-photo.sql`), 기존 표·함수 변경 없음. 함수가 없으면 앱은 삭제 버튼만 숨김. WORK-HANDOFF-0.6.79.md |
| v0.6.80 | **작성만 함, 운영 미적용**. 복구 요청 알림 키 연결. 새 함수 `public.travel_recovery_push_settings()` 1개(`recovery-push-keys.sql`, service_role 전용, 읽기만). push_settings·push_devices 변경 없음, 새 키 쌍 없음. Edge Function `travel-password` 재배포(Secrets 불필요). WORK-HANDOFF-0.6.80.md |
| v0.6.81 | 코드상 서버 변경 없음. **운영 Auth 설정(2026-12-10, ChatGPT·이청)**: Custom SMTP를 Resend(`smtp.resend.com:465`, 발신 `noreply@mail.icheong.com`)로, Redirect URLs에 `…/account.html**`, Reset password 템플릿을 `supabase/templates/reset-password.html`로. Gmail SMTP는 535로 중단. 상세 `supabase/templates/README.md` |
| v0.6.82 | **운영 적용 완료**(photo_storage_v0682, 2026-12-10, 적용 전후 기존 사진 해시 일치 확인). 사진 Storage(새로 올리는 사진부터). `db-drafts/photo-storage.sql`: 버킷 2개, storage 정책 2개, 열 3개(+photo NOT NULL 해제), 표 2개, 도우미 함수, 트리거 4개, 함수 `travel_photo`·`travel_photo_storage_report`. 기존 base64 사진은 그대로 표시. WORK-HANDOFF-0.6.82.md |
| v0.6.83 | **운영 적용됨** (migration `diary_photo_storage_v0683`, 2026-12-10 KST). 개인 세줄일기 사진 Storage. `db-drafts/diary-photo-storage.sql`: 열 `personal_backups.legacy_body`(예전 base64 원본 보관), 경로 허용 `personal-photos/{회원}/diary/{날짜}/{uuid}.jpg`, 함수 `travel_personal_backup` 교체(입출력 호환, 경로·해시 기록, 원본 해시 비교), `travel_photo_storage_report` 교체(일기 사진 수). `diary_state`·`diary_generation`과 `diary_lifecycle`로 사진만 삭제, 휴지통, 복원, 앱 기록 영구 삭제를 지원. 저장소 파일 물리적 삭제는 별도 작업. WORK-HANDOFF-0.6.83.md |
| v0.6.84 | **운영 적용 대기.** `photo-migration.sql`과 Edge Function `travel-photo-migration`. 공동 사진은 원본 해시·수정 시각을 행 잠금으로 확인하고 Storage 경로만 추가한다. 운영자 보고는 집계만 반환한다. 개인 사진은 본인 업로드·다운로드 확인 후 빈 경로에만 기록하며, 삭제 기록이 있으면 자동 복원하지 않는다. 기존 base64 원본과 Storage 파일은 보존한다. |

### v0.6.72 운영 검증
- `personal_backup_v0672` 적용 성공. RLS true, authenticated 직접 SELECT false, anon EXECUTE false, authenticated EXECUTE true, FK confdeltype c. 신규 백업 행 0개(검증 시점).
- `travel-self-delete`의 `/auth/v1/admin/users/{id}` DELETE 코드 확인. 실제 회원 삭제 테스트는 하지 않음.
- 최초 저장 경쟁 조건을 계정별 advisory transaction lock으로 직렬화하고, 요청 expected_owner와 auth.uid 비교 및 클라이언트 중지 검사·일기 계정 고정 추가.
- 기존 SQL 재적용 없음.
