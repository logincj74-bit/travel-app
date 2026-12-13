# travel-central-admin (작성만 함, 운영 미배포)

이청 통합 관리자 인증. 중앙 인증 서버(atgduegsperebglquevq) 토큰을 검증하고 Trip 운영자 세션으로 교환한다.
설계: icheong-edu `docs/ICHEONG_ADMIN_SSO_DESIGN.md` (PR #39).

- `POST {action:'exchange', central_token}` → `{token_hash, type:'magiclink'}` (화면이 `verifyOtp`로 Trip 세션 생성)
- `POST {action:'revoke', central_token}` → `{ok:true, ended}` (연결된 Trip 운영자 계정의 모든 세션 종료)
- 오류: `{error}` — origin 403, bad_request 400, central_session 401, stale_token 401, forbidden 403, replay 409, rate_limited 429, server_error 500

검증 순서: 출처 → 형식 → 중앙 `icheong_central_session()`(서명·만료·세션 폐기·이메일 인증) → 토큰 발급 5분 이내 →
`travel_central_admin_service('claim')`(연결·운영자·1시간 20회·(중앙 세션, iat) 일회용) → `generateLink(magiclink)`.

배포: `supabase functions deploy travel-central-admin --no-verify-jwt`
Secrets: `CENTRAL_SUPABASE_URL`, `CENTRAL_PUBLISHABLE_KEY` (공개 키). 중앙 service role 키는 두지 않는다.
선행: 중앙 `icheong_central_session()` (icheong-edu 마이그레이션 20261214120000), Trip `db-drafts/central-admin.sql`.
검사: `node tests/central-admin-edge.test.mjs`, `tests/sql/central-admin-checks.sql`.
