# Supabase Auth 메일 운영 설정 (2026-12-10 기준)

운영 프로젝트 `uuyqhqeautyfveprfjxb`(eodikkaji-travel). **API Key·비밀번호는 이 저장소에 기록하지 않는다.**

## 발송 서비스: Resend
| 항목 | 값 |
|---|---|
| 서비스 | Resend (https://resend.com), 지역 Tokyo (ap-northeast-1) |
| 발송 도메인 | `mail.icheong.com` (icheong.com 서브도메인, 가비아 DNS) — 2026-12-10 13:51경 Verified |
| 보내는 주소 / 이름 | `noreply@mail.icheong.com` / `이청 Trip` (수신 메일함 없음, Receiving 비활성) |
| API Key | 이름 `ICHEONG Trip SMTP`, Sending access, 도메인 mail.icheong.com — 값은 Supabase 화면에만 있음 |

## Supabase › Authentication › Emails › SMTP Settings
| 항목 | 값 |
|---|---|
| Enable custom SMTP | ON |
| Sender email / name | `noreply@mail.icheong.com` / `이청 Trip` |
| Host / Port | `smtp.resend.com` / `465` |
| Username | `resend` |
| Password | Resend API Key (저장소·채팅·문서에 기록 금지) |

## URL Configuration
- Site URL: `https://logincj74-bit.github.io/travel-app/account.html`
- Redirect URLs: `https://logincj74-bit.github.io/travel-app/account.html`, `https://logincj74-bit.github.io/travel-app/account.html**`
- 도메인 이전(trip.icheong.com) 때 새 주소도 추가하고 메일 링크를 다시 확인할 것

## 메일 템플릿
- Reset password: 제목 `[이청 Trip] 비밀번호 재설정 안내`, 본문 `reset-password.html`

## 가비아 DNS (Resend 인증용으로 추가한 4개, 기존 레코드 6개는 그대로)
| 종류 | 호스트 | 용도 |
|---|---|---|
| TXT | `resend._domainkey.mail` | DKIM 공개키(값은 Resend 대시보드) |
| CNAME | `rsend.mail` | 발송(SPF) 관련 |
| CNAME | `send.mail` | 발송(SPF) 관련 |
| TXT | `_dmarc` | `v=DMARC1; p=none;` (감시만, 차단 정책 아님) |
- 인증·발송이 성공한 상태이므로 이유 없이 바꾸지 않는다. 상용화 때 DMARC 정책 강화 검토.

## 이력
- 2026-12-10 Gmail SMTP 시도 → 실패, Resend로 전환
  1. Host 오타(`stmp.gmail.com`)로 DNS 조회 실패 → `smtp.gmail.com`으로 수정
  2. 연결 후 `535 5.7.8 Username and Password not accepted (BadCredentials)` — 앱 비밀번호를 새로 발급해도 반복(12:58:48 KST 최종 실패)
  3. 브랜드 발송 주소와 장기 운영을 고려해 Resend + 자체 도메인으로 전환
  - Gmail에서 만든 앱 비밀번호는 다른 곳에서 쓰지 않으면 Google 계정 › 보안 › 앱 비밀번호에서 삭제 권장
- 2026-12-10 13:53:11 KST `/recover` 200(user_recovery_requested) → 네이버 메일 수신 → 재설정 → 새 비밀번호 로그인 성공(아이패드 Safari)
