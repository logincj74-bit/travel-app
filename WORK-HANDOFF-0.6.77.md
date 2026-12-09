# WORK-HANDOFF 0.6.77 — 비밀번호 변경·분실 복구

- 기준: main 7f2bfc2 (v0.6.76) / 브랜치 premium-v0.6.77 / PR #61 https://github.com/logincj74-bit/travel-app/pull/61
- 운영 주소 유지(logincj74-bit.github.io/travel-app). trip.icheong.com 이전과 무관(허용 목록에만 미리 포함).
- **운영 DB·Edge Function·Auth 설정은 아직 아무것도 바꾸지 않음.** 아래 순서로 ChatGPT가 검토 후 적용.

## 1. 기능
| 위치 | 내용 |
|---|---|
| 마이 › 내 계정 › 비밀번호 변경 | 현재·새·확인. 8자 이상(최대 72바이트), 보기/숨기기, 일치 실시간 표시. Edge Function `change`가 현재 비밀번호를 GoTrue password grant로 확인 → admin으로 변경 → 이 세션 외 모든 세션 종료 |
| 로그인 › 비밀번호를 잊으셨나요? › 이메일 | `resetPasswordForEmail(redirectTo=…/account.html?recovery=email)`. 4xx도 같은 "보냈어요" 안내(가입 여부 비노출), 429만 별도 안내. 링크 처리: `token_hash`가 있으면 `verifyOtp(type=recovery)`, 없으면 PKCE 자동 교환. JWT `amr`이 recovery/otp(1시간 이내)일 때만 새 비밀번호 화면 — 다른 일반 로그인 세션이 있어도 그 세션으로 바꾸지 않음 |
| 로그인 › 잊으셨나요? › 복구 코드 | 이메일/휴대폰 + 10자리 코드 + 새 비밀번호 → Edge Function `redeem`. 성공 시 모든 세션 종료 후 로그인 화면(아이디 채워 줌). 코드 자체는 세션을 만들지 않으므로 새 비밀번호 설정 전 데이터 접근 불가 |
| 마이 › 앱 운영 · 회원 관리 › 임시 비밀번호(복구 코드) 발급 | 검색(정확히 일치: 이메일·실명·닉네임·휴대폰), 본인 확인 방법(전화·대면·문자·기타)+확인 체크 필수, 발급(15분 카운트다운)·코드/안내문 복사·취소·재발급·최근 30건 이력. 운영자 아니면 섹션·링크 없음, 서버도 거부 |

임시 비밀번호 대신 **일회용 복구 코드**를 택함: 운영자가 회원 비밀번호를 알게 되지 않고, 코드로는 로그인이 불가하며, 회원이 직접 정한 비밀번호만 남음.

## 2. 서버 구성 (저장소에만 있음)
- `db-drafts/password-recovery.sql` (migration 이름 예: `password_recovery_v0677`)
  - 표 `travel_shared.password_recovery_codes`: code_hash = sha256(id:code)만 저장(원문 저장·로그 없음), 15분, used/revoked/attempts, 회원당 열린 코드 1개(부분 고유 인덱스), auth.users 삭제 시 cascade
  - 표 `travel_shared.password_attempts`: 실패 횟수 제한용(IP는 sha256 해시만)
  - 두 표 RLS on, public/anon/authenticated 권한 없음
  - `public.travel_password_recovery(jsonb)` — authenticated 실행, 함수 안에서 app_operator + 현재 세션(auth.sessions) 확인. search/issue/revoke/history. 본인 발급 금지, 운영자당 시간당 20건
  - `public.travel_password_service(jsonb)` — **service_role만** 실행. redeem(행 잠금 FOR UPDATE로 동시 요청 중 1건만 성공, 5회 틀리면 잠김, IP 20회·계정 10회/15분 제한, 실패 응답은 계정 존재 여부와 무관하게 동일), release(비밀번호 저장 실패 시 2분 내 되돌림), rate/record(변경 시도 제한), end-sessions
  - 권한 확인에 user_metadata 사용 안 함
- `supabase/functions/travel-password/` (index.ts + handler.js)
  - CORS 허용: `https://logincj74-bit.github.io`, `https://trip.icheong.com` (그 외 403)
  - env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY (Supabase 기본 제공). service_role은 서버에만
  - 오류는 정해진 코드만 반환(개인정보·내부 메시지 없음), Cache-Control no-store

## 3. 운영 적용 순서 (ChatGPT)
0. 대상 프로젝트 `uuyqhqeautyfveprfjxb` 확인(청라학원 아님). 적용 전 확인:
   - `select to_regclass('travel_shared.app_operator'), to_regclass('travel_shared.directory');` 둘 다 존재
   - directory 컬럼 account, real_name, nickname, phone 존재(다르면 중단하고 알림)
   - `select count(*) from auth.users;` 기록(적용 후 동일해야 함)
1. SQL Editor에서 `db-drafts/password-recovery.sql` 전체 실행 → 파일 끝 확인 쿼리 실행
2. Edge Function 배포: `supabase functions deploy travel-password --no-verify-jwt --project-ref uuyqhqeautyfveprfjxb`
   - Functions › travel-password › Secrets에 SUPABASE_ANON_KEY 존재 확인(없으면 publishable/anon 키 등록)
   - 기존 travel-self-delete가 비밀번호를 확인하는 방식과 비교해 같은 키 사용 확인
3. Auth 설정
   - URL Configuration › Redirect URLs 추가: `https://logincj74-bit.github.io/travel-app/account.html` (`?recovery=email` 포함 허용되도록 `…/account.html**` 권장). 나중에 `https://trip.icheong.com/account.html**`
   - Email Templates › Reset Password 링크를 `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=recovery` 로 변경 → 다른 브라우저·iPhone 홈 화면 앱에서도 열림(변경 전에는 요청한 같은 브라우저에서만)
   - **SMTP 확인**: 기본 메일은 팀 주소에만 가거나 시간당 매우 적게 발송될 수 있음 → Custom SMTP 설정 여부 확인. 안 되면 당분간 복구 코드만 사용
   - (권장) Providers › Email › Secure password change 켜기
4. PR 병합 → 배포 확인(sw VERSION v0.6.77)
- 순서가 뒤바뀌어도 앱 오류는 없음: 함수 없으면 "서버 준비 중" 안내, SQL 없으면 운영자 화면에 "SQL 적용 전"

## 4. 운영 확인 (테스트 계정만 — 실제 회원 비밀번호 변경 금지)
1. 테스트 계정 생성 → 마이에서 비밀번호 변경: 틀린 현재 비밀번호 거부, 정상 변경 후 새 비밀번호로 로그인, 다른 기기 로그아웃 확인
2. 이메일 재설정: 메일 수신 → 링크 → 새 비밀번호 → 로그인. 없는 이메일도 같은 안내
3. 운영자 계정으로 테스트 계정에 복구 코드 발급 → 다른 브라우저에서 코드 사용 → 로그인. 같은 코드 재사용 거부, 재발급 후 이전 코드 거부
4. 일반 회원 계정: 마이에 앱 운영 링크 없음, `rpc('travel_password_recovery',{input:{action:'history'}})` → forbidden
5. 여행·일기·함께 여행·길동무 그대로, `select count(*) from auth.users` 동일

## 5. 검사 결과 (로컬)
- release 72 PASS / password-edge 27 / SQL(PostgreSQL 16 모의 auth) 44 / 비밀번호 화면 152/152 / 기존 화면 215/215
- CI: checks + browser + sql(postgres:16 서비스) 작업

## 6. 알려진 한계
- 비밀번호를 바꿔도 이미 발급된 access token은 만료(기본 1시간)까지 유효. 다만 앱 RPC는 auth.sessions를 확인하므로 끝난 세션은 대부분 막힘
- 세션을 훔친 사람이 `updateUser`를 직접 부르는 경우는 Secure password change로 막는 것을 권장
- 실기기·운영 메일 발송 미검증

## 7. 롤백
- 앱: 병합 커밋 revert
- 기능만 끄기: `revoke execute on function public.travel_password_recovery(jsonb) from authenticated; revoke execute on function public.travel_password_service(jsonb) from service_role;` + `supabase functions delete travel-password`
- 완전 제거: SQL 파일 끝 주석의 drop 문(복구 코드·시도 기록만 삭제, 회원·여행 데이터 영향 없음)
- Auth 이메일 템플릿은 원래 문구로 되돌리면 됨

## 최종 보안 검토 추가
- 비밀번호 변경 시 service_role 전용 RPC로 현재 세션 소유권과 존재 확인.
- 복구 시도 버킷별 advisory lock, 요청 길이 제한, SDK 버전 고정.
- 저장 결과가 불명확할 때 복구 코드 재활성화 금지(명확한 약한 비밀번호 거절에만 허용).
- 이메일 token_hash 검증 실패 시 기존 로그인 세션을 재설정에 사용하지 않음.
- 운영 메일·실기기 검증 별도.
