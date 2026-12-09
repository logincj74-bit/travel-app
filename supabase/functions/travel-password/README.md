# travel-password (v0.6.77)

비밀번호 변경(로그인 회원)과 운영자 발급 복구 코드 사용(로그인 전)을 처리하는 Edge Function.

- 파일: `index.ts`(Deno 진입점, Supabase 연결) + `handler.js`(처리 로직, `tests/password-edge.test.mjs`로 검사)
- 필요한 SQL: `db-drafts/password-recovery.sql` (먼저 적용)
- 배포: `supabase functions deploy travel-password --no-verify-jwt --project-ref uuyqhqeautyfveprfjxb`
  - 로그인 전 요청은 공개 키(sb_publishable_…, JWT 아님)로 오므로 JWT 자동 검사를 끈다. 로그인 회원 확인은 함수 안에서 한다.
- 환경 변수: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` (Supabase가 자동으로 넣음. 클라이언트에 service_role 키를 두지 않는다)
- 허용 주소(CORS): `https://logincj74-bit.github.io`, `https://trip.icheong.com` (그 밖의 Origin은 403)

## 요청
| action | 필요한 것 | 성공 |
|---|---|---|
| `change` | Authorization: Bearer 회원 토큰, `current`, `password` | `{ ok: true }` · 다른 기기 로그인 종료 |
| `redeem` | `identity`(이메일 또는 010 번호), `code`, `password` | `{ ok: true }` · 모든 기기 로그인 종료 |

오류: `{ error: 'invalid_current' | 'same_password' | 'weak_password' | 'invalid_code' | 'rate_limited' | 'login_required' | 'origin' | 'bad_request' | 'server_error' }`
