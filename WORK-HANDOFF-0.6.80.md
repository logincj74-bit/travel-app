# WORK-HANDOFF 0.6.80 — 복구 요청 푸시 알림 정상화 · 기존 VAPID 키 연결 · 검사 간헐 실패 수정

- 기준: main 195dddede4bc507dee9b31cc23ff3e0a175bd11c (v0.6.79) / 브랜치 `premium-v0.6.80` / PR #64 https://github.com/logincj74-bit/travel-app/pull/64
- **운영 DB·Edge Function은 바꾸지 않았다.** SQL 1개 적용 + Edge Function 재배포는 ChatGPT가 한다. **Edge Function Secrets 등록 필요 없음.**
- 기존 VAPID 키 쌍·push_devices·모임 알림 함수는 건드리지 않는다. 새 키 쌍을 만들지 않는다.

## 1. 문제 B: v0.6.79 main 검사 `vapid_key` 실패 — 원인 확정
- **원인**: 테스트가 VAPID 키를 Node `crypto.createECDH('prime256v1').getPrivateKey()`로 만든다. 이 함수는 비공개키 스칼라의 **앞자리 0x00 바이트를 빼고** 돌려줘서, 약 1/256 확률로 31바이트가 된다. `webpush.js`는 비공개키가 정확히 32바이트가 아니면 `vapid_key`로 거부했다.
- **재현**(로컬 Node 22): 키 20,000개 중 74개(0.37%)가 31바이트. 그중 하나로 `vapidHeader()`를 부르면 `Error: vapid key / code: 'vapid_key'`가 같은 줄(webpush.js:34)에서 난다. 같은 키를 JWK로 내보내면 32바이트(앞 0 포함)다.
- **PR에서는 성공하고 main에서 실패한 이유**: 키가 무작위라서. recovery-edge 검사가 한 번 돌 때 키를 5개 만들기 때문에 한 번 실행에서 실패할 확률은 약 1.8%다. PR 실행 2회는 통과했고, 병합 후 실행에서 걸렸다. 코드 차이가 아니라 확률 문제다.
- **운영에도 해당될 수 있음**: 운영 `push_settings.private_key`가 같은 방식으로 만들어졌다면 31바이트 표기(base64url 42자)일 수 있다. 그래서 검사만 고치지 않고 **코드를 고쳤다**.
- **수정**(`webpush.js`):
  - `normalizePrivateKey`: 31바이트 이하면 앞을 0으로 채워 32바이트로 만든다(같은 수). 33바이트이면서 0x00으로 시작하면 그 바이트를 뗀다. 표준 base64와 JWK JSON도 받는다. 0이거나 32바이트를 넘으면 거부.
  - `normalizePublicKey`: 65바이트 비압축(0x04로 시작)만 받는다.
  - `checkVapidPair`: 비공개키로 서명하고 공개키로 검증해 실제 짝인지 확인한다. 형식 오류는 `vapid_key`, 짝 불일치는 `vapid_mismatch`.
- **검사를 느슨하게 만들지 않음**: 31바이트 키를 일부러 만들어 매번 검사하고(결정적), 무작위 키 600개 반복 검사를 추가했다. CI는 recovery-edge를 5번 반복한다. 고치기 전 코드는 31바이트 키에서 항상 실패한다.

## 2. 문제 A: 기존 VAPID 키 재사용 (Secrets 불필요)
- 새 SQL `db-drafts/recovery-push-keys.sql`: `public.travel_recovery_push_settings()` → `{public_key, private_key}`
  - **service_role만 실행**(public·anon·authenticated 회수 — 일반 회원·비회원·운영자 브라우저 모두 불가). 읽기만 하고 worker_token은 돌려주지 않는다
  - 기존 `travel-group-push`가 `travel_group_push_worker('settings')`로 같은 키를 읽는 방식과 같은 원칙(서버 함수 → Edge Function 메모리)
- Edge Function `travel-password`:
  - 이 함수로 키를 읽어 5분 동안 메모리에 보관하고, 형식 정리와 짝 확인 뒤에 서명에만 쓴다
  - 응답·로그에는 키 값을 넣지 않는다(로그는 접수 수와 이유만)
  - v0.6.78의 `VAPID_PUBLIC_KEY`·`VAPID_PRIVATE_KEY` Secrets는 더 이상 읽지 않는다(등록돼 있어도 무시)
- 운영자 화면은 지금처럼 공개키만 받아 구독에 쓴다(기존 모임 알림 구독을 그대로 공유하고, 재구독하지 않음)
- 저장소·소스에 키를 넣지 않았다(정적 검사로 43자 이상 키 모양 문자열이 없는지 확인)

## 3. 시험 알림 결과 구분 (운영자 화면)
| 결과 | 화면 안내 |
|---|---|
| 1대 이상 접수(2xx) | "푸시 서비스가 시험 알림을 접수했어요(기기 N대). **접수는 실제 수신을 보장하지 않아요.** 몇 초 안에 알림이 뜨는지 확인…" |
| 만료(404/410) | 서버가 그 기기를 지운다. "구독이 만료돼 지웠어요. ‘이 기기에서 요청 알림 받기’를 다시 눌러 주세요" → 다시 누르면 그 기기만 새 구독 |
| 푸시 서비스 거부(401/403) | "푸시 서비스가 서버 키를 거부했어요(운영 설정 확인 필요)" |
| 발송 실패(그 밖) | "푸시 서비스로 보내지 못했어요" |
| 등록 기기 없음 | "알림 받을 기기가 등록돼 있지 않아요" |
| 서버 키 없음 | "알림 서버 키를 찾지 못했어요(운영 설정 필요)" — SQL 적용 전 |
| 공개·비공개 짝 불일치 / 형식 오류 | 각각 따로 안내 |
| 기기 알림 권한 미허용 | 서버를 부르기 전에 "기기 알림 권한 미허용" 안내 |
- 만료 안내 뒤 다시 켜기를 하면 공유 구독이 바뀌므로 "모임 알림도 쓰신다면 길동무 › 알림 설정에서 다시 켜 주세요"를 함께 안내한다(만료된 구독은 모임 알림에서도 이미 쓸 수 없는 상태)

## 4. 흐름 (변경 없음, 키만 연결)
요청 → 서버 접수 → 운영자 기기 Web Push(앱이 닫혀 있어도) → 알림 탭 → 운영자 로그인 → 해당 요청 → 본인 확인 → 코드 발급 → 문자·공유 → 회원 새 비밀번호 → 완료 알림 → 미처리 건수 갱신. 알림 문구에는 이름·번호·이메일·코드가 없다(요청 번호만).

## 5. 변경 파일
- 새 파일: `db-drafts/recovery-push-keys.sql`, `tests/sql/recovery-push-keys.test.cjs`, `WORK-HANDOFF-0.6.80.md`
- 수정:
  - Edge Function: `supabase/functions/travel-password/webpush.js`·`handler.js`·`index.ts`·`README.md`
  - 화면: `recovery-inbox.js`
  - 검사: `tests/recovery-edge.test.mjs`, `tests/recovery-e2e.cjs`, `tests/password-checks.cjs`, `tests/release-0.6.13.mjs`, `tests/sql/password-recovery-mock.sql`(운영과 같은 push_settings 열), `tests/sql/recovery-requests.test.cjs`
  - CI·문서: CI 워크플로, `db-drafts/SERVER-CHANGES.md`, `README.md`
  - 버전 0.6.80(모든 `?v=`, sw.js VERSION, trip-subnav.js)

## 6. 운영 적용 순서 (ChatGPT)
0. 대상 `uuyqhqeautyfveprfjxb` 확인(청라학원 아님). 읽기 확인(키 값은 출력하지 않음):
   `select char_length(public_key), char_length(private_key) from travel_shared.push_settings;` → 보통 87 / 43(42도 정상 처리)
   `select count(*) from travel_shared.push_devices;` `select count(*) from travel_shared.recovery_alert_devices;` 기록
1. SQL Editor: `db-drafts/recovery-push-keys.sql` 실행 → 끝의 확인 쿼리(proacl에 service_role만)
2. Edge Function 재배포: `supabase functions deploy travel-password --no-verify-jwt --project-ref uuyqhqeautyfveprfjxb`
   - **Secrets 추가 불필요.** v0.6.78 안내대로 VAPID_* Secrets를 넣었다면 그대로 두어도 되고 지워도 된다(읽지 않음)
3. PR 병합 → Pages 배포 확인(sw VERSION v0.6.80)
- 순서가 바뀌어도: SQL 전에 함수를 배포하면 시험 알림이 "서버 키를 찾지 못했어요"로 나오고 나머지는 동작. 함수 전에 SQL만 적용하면 영향 없음

## 7. 운영 검증 (테스트 계정·운영자 휴대폰)
1. 운영자 아이폰: Safari › 공유 › 홈 화면에 추가 → 홈 화면 앱으로 로그인 → 운영 화면 › 🔔 이 기기에서 요청 알림 받기 → 권한 허용
2. 시험 알림 보내기 → 화면 "접수했어요" + **휴대폰에 알림이 실제로 뜨는지**(잠금 화면 포함)
3. 앱 완전 종료 → 다른 기기에서 테스트 계정 번호로 복구 요청 → 운영자 휴대폰 알림(이름·번호 없음) → 탭 → 로그인 → 그 요청
4. 코드 발급 → 문자 → 테스트 기기에서 새 비밀번호 → **복구 완료 알림 수신**, 미처리 0
5. 모임 알림 회귀: 테스트 모임 채팅·초대 알림이 그대로 오고 누르면 길동무 화면
6. Edge Function 로그에 키 값이 없는지(접수 수·이유만), `push_devices` 건수 동일

## 8. 자동 검사 (로컬, 이 브랜치)
| 검사 | 결과 |
|---|---|
| release | 통과(v0.6.80 검사 추가, v0.6.78 검사 1건을 새 키 방식으로 갱신) |
| recovery-edge | 39 passed, **20회 연속 통과**(키 600개 반복 포함, 31바이트 키 결정적 검사) |
| password-edge | 29 passed |
| SQL | password-recovery 45 · recovery-requests 47 · recovery-push-keys(신규) 11 · diary-photo 21 |
| recovery-e2e | 77/77, **3회 연속**(매번 31바이트 표기 비공개키를 push_settings에 넣고 서버 함수로 읽어 발송, 구독 만료 → 다시 켜기, 모임 채팅·초대 알림 회귀 포함) |
| password-checks / browser-checks / diary-photo-checks | 247/247(기기 알림 권한 미허용 안내 검사 추가) · 215/215 · 92/92 |
| deno check index.ts | 오류 0. Deno에서 31바이트 키 서명·짝 확인 통과, 무작위 키 400개 통과 |

## 9. 실기기 미검증 (중요)
- **실제 푸시 수신 전체**: FCM·Apple로 실제 전송, 아이폰 홈 화면 PWA 권한 허용, 시험 알림 수신, 앱 종료 상태 수신, 잠금 화면 표시, 알림 탭 후 이동, 완료 알림 수신 — 모두 실기기에서 확인 필요. 자동 검사는 암호문·서명의 정확성과 서비스 워커 처리(DevTools 전달, 합성 클릭)까지만 확인했다
- 운영 push_settings의 실제 키 형식(base64url 여부, 길이)과 짝: 7절 2의 시험 알림 결과로 확인(짝이 틀리면 vapid_mismatch로 표시)
- 이메일 비밀번호 재설정(SMTP·Auth 설정)은 이번 작업과 별개로 여전히 운영 미검증

## 10. 롤백
- 앱: 병합 커밋 revert
- 알림만 끄기: `drop function if exists public.travel_recovery_push_settings();` → 시험 알림이 "서버 키를 찾지 못했어요", 나머지 기능·모임 알림 그대로
- Edge Function: 이전 버전으로 재배포(v0.6.79 소스)
