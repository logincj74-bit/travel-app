# travel-password (v0.6.77, v0.6.78 복구 요청·운영자 알림 추가)

비밀번호 변경(로그인 회원)과 운영자 발급 복구 코드 사용(로그인 전)을 처리하는 Edge Function.

- 파일: `index.ts`(Deno 진입점, Supabase 연결) + `handler.js`(처리 로직, `tests/password-edge.test.mjs`·`tests/recovery-edge.test.mjs`로 검사) + `webpush.js`(v0.6.78 Web Push 암호화·VAPID, 외부 라이브러리 없음)
- 필요한 SQL: `db-drafts/password-recovery.sql` (먼저 적용)
- 배포: `supabase functions deploy travel-password --no-verify-jwt --project-ref uuyqhqeautyfveprfjxb`
  - 로그인 전 요청은 공개 키(sb_publishable_…, JWT 아님)로 오므로 JWT 자동 검사를 끈다. 로그인 회원 확인은 함수 안에서 한다.
- 환경 변수: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` (Supabase가 자동으로 넣음. 클라이언트에 service_role 키를 두지 않는다)
- (v0.6.80) 알림 키: 별도 Secrets 없음. 기존 모임 알림 키 쌍(`travel_shared.push_settings`)을 service_role 전용 `public.travel_recovery_push_settings()`(`db-drafts/recovery-push-keys.sql`)로 읽어 서버 안에서만 서명에 쓴다(5분 보관). 비공개키 앞자리 0이 빠진 31바이트 표기도 32바이트로 맞춰 쓰고, 공개·비공개 짝을 서명으로 확인한다. 키가 없거나(`vapid_missing`) 짝이 다르거나(`vapid_mismatch`) 형식이 틀리면(`vapid_key`) 알림만 보내지 않고 나머지 기능은 동작. v0.6.78의 VAPID_* Secrets는 더 이상 읽지 않는다
- 허용 주소(CORS): `https://logincj74-bit.github.io`, `https://trip.icheong.com` (그 밖의 Origin은 403)

## 요청
| action | 필요한 것 | 성공 |
|---|---|---|
| `change` | Authorization: Bearer 회원 토큰, `current`, `password` | `{ ok: true }` · 다른 기기 로그인 종료 |
| `redeem` | `identity`(이메일 또는 010 번호), `code`, `password` | `{ ok: true }` · 모든 기기 로그인 종료 · (v0.6.78) 저장 성공 후 `finish`로 요청 완료 기록 + 운영자 완료 알림 |
| `request` (v0.6.78) | `identity`, `memo`(선택, 100자) · 로그인 불필요 | 항상 `{ ok: true }`(가입 여부 비노출). IP 1시간 5회 초과만 429. 일치 회원이면 운영자 기기로 푸시(응답 뒤에 보냄) |
| `alert-test` (v0.6.78, v0.6.80 결과 구분) | Authorization: Bearer 운영자 토큰 | `{ ok, sent, accepted, expired, rejected, failed, devices, reason }` · 그 운영자 기기로 시험 알림. reason: null(1대 이상 접수) · no_devices · vapid_missing · vapid_mismatch · vapid_key · expired(모두 404/410, 서버에서 지움) · push_rejected(401/403) · send_failed. accepted는 푸시 서비스 접수이지 휴대폰 표시 확인이 아님 |

오류: `{ error: 'invalid_identity' | 'forbidden' | 'invalid_current' | 'same_password' | 'weak_password' | 'invalid_code' | 'rate_limited' | 'login_required' | 'origin' | 'bad_request' | 'server_error' }`
