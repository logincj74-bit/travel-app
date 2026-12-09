# WORK-HANDOFF 0.6.78 — 비밀번호 복구 요청: 회원 ↔ 운영자 한 흐름

- 기준: main 7f2bfc2 (v0.6.76) + PR #61(v0.6.77, 미병합) 위에 작업 / 브랜치 `premium-v0.6.78` / PR #62 https://github.com/logincj74-bit/travel-app/pull/62
- **PR #61의 커밋을 모두 포함한다.** #61을 먼저 병합해도, #61을 닫고 이 PR만 병합해도 된다.
- **운영 DB·Edge Function·Auth 설정은 아무것도 바꾸지 않았다.** 아래 순서로 ChatGPT가 적용한다.

## 1. 무엇이 이어졌나 (요청 11개 항목)
| # | 요구 | 구현 |
|---|---|---|
| 1 | 로그인 못 한 회원이 요청 | 로그인 › 비밀번호를 잊으셨나요? › **🙋 운영자 요청**(첫 탭). 휴대폰 번호 또는 이메일 + 남길 말(선택). 4단계 안내 표시 |
| 2 | 서버 접수 | Edge Function `travel-password` action `request` → `travel_password_service('request')` → 표 `password_recovery_requests` |
| 3 | 앱이 꺼져 있어도 운영자 휴대폰 푸시 | 접수 즉시 운영자 기기(`recovery_alert_devices`)로 Web Push(aes128gcm + VAPID, `webpush.js`). 서비스 워커가 "비밀번호 복구 요청이 접수됐어요" 표시. 알림 내용엔 요청 번호만(이름·번호 없음) |
| 4 | 알림 → 운영자 인증 → 그 요청 | 알림 클릭 → `operator.html?request=<id>`. 로그인 끝났으면 "운영자 로그인" → `account.html?return=operator&request=<id>` → 로그인 → 그 요청 카드가 열리고 강조됨. 운영자 아니면 내용 없이 거부(서버도 거부) |
| 5 | 놓쳐도 확인 | 마이 › **🙋 비밀번호 복구 요청 · 미처리 N건**(빨간 숫자, 운영자만) + 운영 화면 맨 위 요청함(미처리 N건 배지, 60초마다·화면 복귀 시 새로 고침) |
| 6 | 등록 정보 확인 후 재검색 없이 발급 | 요청 카드: 이름·닉네임·등록 휴대폰(📞 전화 걸기)·이메일·가입일·요청 방식·횟수·메모 → 본인 확인 방법 + "본인임을 확인했어요" → **복구 코드 발급**(요청 번호로 바로 발급, 회원 찾기 없음) |
| 7 | 문자 보내기 | `sms:<등록번호>?body=…`(아이폰 `&body=`) — 받는 사람·코드·15분·입력 위치·바로가기 링크가 채워진 문자 앱이 열림 |
| 8 | 공유·복사 | 📤 공유하기(navigator.share, 지원하는 기기에서만 보임 — 카카오톡 등 선택) · 📋 안내 문구 복사 · 보낼 문구 미리 보기 |
| 9 | 회원 코드 입력 | 로그인 화면에 "복구 요청을 보냈어요 · 받은 복구 코드 입력하기"(이 기기 72시간), 문자 속 링크(`account.html?view=forgot&by=code`)도 같은 화면. 번호 미리 채움 |
| 10 | 실제 변경 성공 때만 완료 | Edge Function이 Auth 저장 성공(`updateUserById` ok) **뒤에만** `finish` → `password_set_at`·`completed_at` 기록 → 운영자 화면 "복구 완료" + 완료 알림. 저장 실패·시간 초과면 완료 아님 |
| 11 | 계정·기록 유지 | 같은 auth.users 행의 비밀번호만 바뀜(회원 번호·이메일·여행 데이터 그대로). 모든 기기 로그인 종료 후 새 비밀번호로 로그인 |

**문자 발송 구분**: 앱은 "문자 앱을 열었어요(시각)"만 기록한다(`contacted_via='sms'`). 실제 전송 여부는 알 수 없으며 화면에 그렇게 안내한다. 공유·복사도 각각 기록.

## 2. 보안 요구 유지
- 가입 여부 비노출: `request`는 가입·미가입·하루 한도 초과 모두 `200 {ok:true}` 동일, 요청 번호도 안 돌려줌. 알림은 응답 뒤(background)에 보내 응답 시간 차이 없음. IP 한도(1시간 5회)만 429 — 계정과 무관
- 중복 제한: 회원당 열린 요청 1건(부분 고유 인덱스, 다시 누르면 횟수만 +1), 같은 요청 재알림 30분 간격, 같은 아이디(정리한 번호·이메일) 하루 3회, 72시간 지나면 만료, 끝난 요청 90일 뒤 삭제
- 운영자 권한: 모든 운영자 동작은 `travel_password_recovery`가 `app_operator` + 살아 있는 세션 확인. 시험 알림은 Edge Function이 `operator-check`. 자기 계정 요청은 다른 운영자만 처리
- 개인정보: 요청 표엔 입력 원문 없이 회원 번호만. 푸시 내용·알림 문구에 이름·번호·메모 없음. 코드 원문은 서버에 저장 안 함(해시), 운영자 기기에도 저장 안 함(화면 메모리만). IP는 해시로 하루만
- 코드 일회성·만료: v0.6.77 그대로(15분, 1회, 5번 틀리면 잠김, 재발급 시 이전 무효, 동시 사용 1건만). 요청 종료 시 연결 코드도 무효
- 새 표 2개 RLS on, anon·authenticated 권한 없음. 푸시 주소는 Apple·FCM·Mozilla·Windows만 허용, 운영자당 5대

## 3. 이메일 복구 (별도 유지)
✉️ 이메일 탭은 v0.6.77 그대로. **동작하려면 Supabase 설정이 필요**(앱 코드로는 해결 불가):
- Auth › URL Configuration › Redirect URLs: `https://logincj74-bit.github.io/travel-app/account.html**` (주소 이전 시 `https://trip.icheong.com/account.html**`)
- Auth › Email Templates › Reset Password 링크: `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=recovery` (다른 브라우저·홈 화면 앱에서도 열리게)
- Auth › SMTP: 기본 메일은 발송량이 매우 적고 팀 주소 외 제한될 수 있음 → Custom SMTP 설정 여부 확인. 안 되면 운영자 요청 방식만 써도 전체 흐름은 동작
- 휴대폰 번호로만 가입한 계정은 메일이 없으므로 "운영자 요청"으로 안내

## 4. 서버 변경 (저장소에만 있음)
- `db-drafts/password-recovery.sql` — v0.6.77 내용 + v0.6.78 추가. **v0.6.77을 적용했든 안 했든 이 파일 전체를 한 번 실행**(다시 실행해도 안전: `if not exists`, `create or replace`)
  - 새 표 `travel_shared.password_recovery_requests`, `travel_shared.recovery_alert_devices`
  - 열 추가 `password_recovery_codes.password_set_at`
  - 내부 함수 `travel_shared.recovery_phone(text,text)`(외부 실행 권한 없음)
  - 함수 교체 `public.travel_password_recovery(jsonb)`(+ pending, requests, contacted, close, alert-state, alert-register, alert-unregister; issue에 request 연결; history에 done)
  - 함수 교체 `public.travel_password_service(jsonb)`(+ request, alert-targets, alert-result, finish, operator-check)
  - 기존 `travel_shared.push_settings.public_key`(모임 알림 키)를 **읽기만** 함. 모임 알림 표(push_devices)는 건드리지 않음
- `supabase/functions/travel-password/` — `handler.js`, `index.ts`, 새 `webpush.js`(외부 라이브러리 없음, Deno에서 실행 확인)
- 새 비밀 값(Edge Function Secrets): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, (선택) `VAPID_SUBJECT`

## 5. 운영 적용 순서 (ChatGPT)
0. 대상 `uuyqhqeautyfveprfjxb` 확인(청라학원 아님). 읽기 확인:
   - `select to_regclass('travel_shared.app_operator'), to_regclass('travel_shared.directory'), to_regclass('travel_shared.push_settings');` 모두 존재
   - `select column_name from information_schema.columns where table_schema='travel_shared' and table_name='push_settings';` → `singleton`, `public_key` 확인(다르면 중단). 비공개 키 열이 있는지도 여기서 확인
   - `select count(*) from auth.users;` 기록
1. SQL Editor에서 `db-drafts/password-recovery.sql` 전체 실행 → 파일 끝 확인 쿼리(RLS true, anon·authenticated 권한 없음, 새 표 0건)
2. VAPID 키: **기존 모임 알림과 같은 키쌍**이어야 함(한 기기 구독은 키 하나만 가능)
   - `VAPID_PUBLIC_KEY` = `select public_key from travel_shared.push_settings;` 값
   - `VAPID_PRIVATE_KEY` = 기존 모임 알림 발송 쪽(기존 알림 Edge Function Secrets 또는 push_settings의 비공개 키 열)에 있는 짝 키. `supabase secrets list`로 기존 이름 확인
   - 짝을 못 찾으면: 알림만 안 가고(시험 알림이 "알림 서버 키 설정이 아직 안 됐어요" 표시) 마이 건수·요청함·발급·완료는 모두 동작. 새 키쌍으로 바꾸면 기존 모임 알림 구독이 모두 무효가 되므로 하지 말 것
3. `supabase functions deploy travel-password --no-verify-jwt --project-ref uuyqhqeautyfveprfjxb` (+ Secrets 3개)
4. 이메일 쪽 Auth 설정(3절)
5. PR 병합 → Pages 배포 확인(sw VERSION v0.6.78)
- 순서가 바뀌어도 앱 오류 없음: SQL 전 → 요청함 "SQL 적용 전", 마이 건수 숨김 / 함수 전 → 회원 화면 "서버 준비 중" / VAPID 전 → 알림만 없음

## 6. 운영 확인 (테스트 계정만 — 실제 회원 비밀번호 변경 금지)
1. 운영자 휴대폰(아이폰은 홈 화면 앱)으로 운영 화면 › 🔔 이 기기에서 요청 알림 받기 → **시험 알림 보내기 → 실제 알림 오는지**
2. 앱을 완전히 닫음 → 다른 기기에서 테스트 계정 번호로 "운영자 요청" → 운영자 휴대폰 알림 → 탭 → 로그인 → 그 요청
3. 마이 › 비밀번호 복구 요청 미처리 1건 확인
4. 본인 확인 체크 → 발급 → 문자 보내기 → 문자 앱에 번호·문구 채워짐 → **직접 전송** → 테스트 휴대폰에 문자 도착 확인
5. 테스트 기기에서 코드 + 새 비밀번호 → 운영자 화면 "복구 완료"·완료 알림 → 새 비밀번호 로그인, 여행 기록 그대로
6. 없는 번호로 요청 → 같은 화면, 운영자 알림 없음 / 일반 회원은 마이에 메뉴 없음, `rpc('travel_password_recovery',{input:{action:'requests'}})` → access denied
7. `select count(*) from auth.users` 동일

## 7. 자동 검사 결과 (로컬, 이 브랜치)
| 검사 | 결과 |
|---|---|
| `node tests/release-0.6.13.mjs` | 통과(v0.6.78 연결 검사 추가) |
| `node tests/password-edge.test.mjs` | 29 passed |
| `node tests/recovery-edge.test.mjs` (신규) | 21 passed — 암호문을 node:crypto 독립 구현으로 복호화, VAPID 서명 검증, 가입 여부 동일 응답, 완료 기록 순서 |
| `tests/sql/password-recovery.test.cjs` | 45 passed (PostgreSQL 16 모의 auth) |
| `tests/sql/recovery-requests.test.cjs` (신규) | 47 passed |
| v0.6.77 SQL 적용 후 v0.6.78 SQL 재적용(업그레이드 경로) | 두 SQL 검사 모두 통과 |
| `node tests/recovery-e2e.cjs` (신규, 통합) | 70/70 |
| `node tests/password-checks.cjs` | 246/246 (10·11절 신규: iPhone SE·iPhone 15 Pro·Pixel 7·Galaxy S9+·iPad Mini, 라이트·다크) |
| `node tests/browser-checks.cjs` | 215/215 |
| `deno check supabase/functions/travel-password/index.ts` | 오류 0 (v0.6.77에 있던 타입 오류 1건도 함께 고침) |
- 별도 확인: 암호화 결과를 외부 라이브러리 `http_ece`로 복호화 성공(일회 교차 확인, 저장소에는 넣지 않음)
- CI: checks(+recovery-edge) · browser · sql(+recovery-requests) · **recovery-e2e(신규: postgres:16 + Chromium)** — run 번호는 PR 본문·인계문에 기입

## 8. 통합 시나리오(회원 기기 ↔ 운영자 기기) — 에뮬레이션
`tests/recovery-e2e.cjs`: 회원 = iPhone 15 Pro 에뮬레이션, 운영자 = Pixel 7 에뮬레이션(Chromium), 미가입자 = iPhone SE. 서버 = 실제 SQL 적용한 로컬 PostgreSQL + 실제 Edge Function 코드. Auth(GoTrue)·기존 RPC 일부만 가짜.
1. 운영자 로그인 → 마이 "미처리 요청 없음" → 요청함 → 이 기기 알림 켜기(DB에 등록) → 시험 알림 → 서비스 워커 알림 표시
2. 운영자 앱 화면 모두 닫음 + 서버에서 운영자 세션 삭제
3. 회원: 옛 비밀번호 로그인 실패 → 운영자 요청 → 보냄 화면 / 미가입 번호도 같은 화면, 기록·알림 없음
4. Edge Function이 만든 실제 암호문을 운영자 기기 키로 풀어 DevTools `deliverPushMessage`로 서비스 워커에 전달 → 알림 표시(개인정보 없음) → 클릭 처리 → `operator.html?request=…`
5. 로그인 필요 안내 → 로그인 → 그 요청 강조, 등록 정보, 마이 "미처리 1건"
6. 회원 재요청 → 한 건으로 합침·재알림 없음
7. 본인 확인 없이는 발급 불가 → 발급(검색 호출 없음) → sms 링크(번호·본문) 실행·기록 / 공유 / 복사, 코드 기기·서버 미저장
8. 회원: 로그인 화면 안내 → 코드 입력(번호 채움) → 약한 비밀번호 거부 → 저장 → 서버 완료 기록 → 완료 알림 → 운영자 화면 "복구 완료", 미처리 0
9. 옛 비밀번호 거부, 새 비밀번호 로그인 → 같은 계정의 여행 기록 표시, 회원 행·서버 기록 그대로, 같은 코드 재사용 거부, 일반 회원은 요청 주소로 열어도 내용 없음
- 화면 검사(`password-checks.cjs` 10·11절): iPhone SE·iPhone 15 Pro·Pixel 7·Galaxy S9+·iPad Mini, 라이트·다크, 가로 넘침 없음, 콘솔 오류 없음

## 9. 미검증 (중요)
- **실제 푸시 수신 미검증**: FCM·Apple 푸시 서비스로의 실제 전송, 실제 휴대폰(잠금 화면) 표시, 손가락으로 알림 탭 → 앱 열림은 확인하지 못함. 검증한 것은 암호문·VAPID 서명의 정확성과, 같은 내용을 DevTools로 서비스 워커에 넣었을 때의 표시·클릭 처리(합성 이벤트)까지
- **실제 문자 발송 미검증**: sms: 링크의 받는 사람·본문과 클릭 기록까지만. 실제 문자 앱 실행·전송·수신은 실기기에서 확인 필요(특히 아이폰 `&body=`, 안드로이드 삼성 메시지)
- 카카오톡 공유: navigator.share 호출까지만(공유 시트·카카오톡 선택은 실기기)
- 운영 VAPID 비공개 키 위치·짝 여부(5절 2)
- 아이폰: 홈 화면에 추가한 앱(iOS 16.4+)에서만 알림 가능 — 실기기 미검증
- 운영 Supabase Auth의 `updateUserById` 실제 응답, 이메일 발송(SMTP)
- 모든 화면 결과는 Chromium 에뮬레이션이며 실기기 검증이 아님

## 10. 알려진 한계
- 문자 자동 발송(서버 SMS)은 넣지 않음 — 문자 앱을 여는 방식(운영자가 전송 버튼 누름)
- 운영 화면 완료 반영은 화면을 보고 있으면 15초 안(코드 발급 뒤), 화면 복귀 시 즉시. 완료 알림도 감
- 완료 기록(finish) 자체가 실패하면 비밀번호는 바뀌었지만 요청이 "완료 확인 중"으로 남을 수 있음 → 운영자가 "요청 종료(회원이 이미 해결함)"
- 개인정보 처리방침에 복구 요청 항목·보관 기간을 추가함(시행일은 바꾸지 않음 — 고지 필요 여부는 운영자 판단)

## 11. 롤백
- 앱: 병합 커밋 revert
- 기능만 끄기: `revoke execute on function public.travel_password_recovery(jsonb) from authenticated; revoke execute on function public.travel_password_service(jsonb) from service_role;` + `supabase functions delete travel-password`
- 알림만 끄기: Secrets에서 `VAPID_PRIVATE_KEY` 삭제(나머지 동작)
- 완전 제거: SQL 파일 끝 주석의 drop 문(복구 코드·요청·알림 기기·시도 기록만 삭제, 회원·여행 데이터·모임 알림 영향 없음)
