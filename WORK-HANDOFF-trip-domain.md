# 이청 Trip 주소 이사: trip.icheong.com (실행 순서)

결정: 회원이 가족 3명뿐이므로 1~2주 대기 없이 바로 이사하고, 새 주소에서 베타를 시작한다.
준비는 v0.6.74(PR #55)에서 끝났다: 앱에 옛 주소를 직접 적은 곳이 없고, `domain-move.js`가 옛·새 주소 안내를 한 번씩 보여 준다.
이 PR(브랜치 `trip-domain-cutover`)은 문서와 대표 페이지 링크만 바꾼다. 앱 코드·서비스 워커 버전·서버 SQL 변경 없음.

## 0. 이사 전 (가족 3명 각자, 10분)
1. 지금 주소(https://logincj74-bit.github.io/travel-app/)로 앱을 열고 로그인
2. 마이 › 설정 › 서버 자동 백업이 "자동 백업 켜짐"이고 마지막 백업이 방금인지 확인
3. 중요한 개인 여행은 PDF로 저장(예비)

## 1. DNS (운영자, 도메인 구입처)
| 호스트 | 종류 | 값 |
|---|---|---|
| `trip` | CNAME | `logincj74-bit.github.io` |

`@`(A 4개)와 `www`(CNAME)는 대표 페이지용으로 이미 넣은 것을 그대로 둔다.

## 2. 확인 (ChatGPT, Supabase SQL Editor, 읽기만)
```sql
select count(*) as members from auth.users;
select count(distinct owner) as backed_up_members from travel_shared.personal_backups;
select owner, kind, count(*) items, max(updated_at) last_backup
  from travel_shared.personal_backups group by owner, kind order by owner, kind;
```
- 개인 여행이나 일기가 있는 회원은 모두 백업이 있어야 한다. 없으면 0단계를 다시 하고 멈춘다.
- 서버에 옛 주소가 박힌 곳이 없는지 확인: Edge Functions(알림 발송 `travel-*` 등) 소스와
  `select proname from pg_proc where prosrc ilike '%github.io%';` → 있으면 목록을 Claude에게 전달(고치기 전 이사 보류).

## 3. Supabase 주소 설정 (ChatGPT)
Authentication › URL Configuration
- Site URL: `https://trip.icheong.com`
- Redirect URLs에 추가: `https://trip.icheong.com/**`
- 옛 주소 `https://logincj74-bit.github.io/travel-app/**`는 1~3개월 그대로 둔다(옛 메일 링크용)
- Email Templates에 주소를 직접 적었다면 `{{ .SiteURL }}`로 바꾸거나 새 주소로 수정

## 4. GitHub Pages (ChatGPT)
1. 계정 Settings › Pages › Verified domains에 `icheong.com`이 확인(verified) 상태인지 확인(대표 페이지 때 했으면 생략)
2. `travel-app` 저장소 Settings › Pages › Custom domain에 `trip.icheong.com` 저장
   - GitHub이 main에 `CNAME` 파일 커밋을 자동으로 만든다. 다음 작업 전 반드시 pull. **이 파일을 지우면 주소가 풀린다.**
3. DNS check successful → 인증서 발급(보통 수 분, 길면 24시간) → **Enforce HTTPS** 체크

## 5. 이사 확인 (운영자 실기기 + ChatGPT)
`BETA-CHECKLIST.md` 7절 전체. 핵심:
- [ ] `https://logincj74-bit.github.io/travel-app/` → `https://trip.icheong.com/` 자동 이동, 자물쇠(HTTPS)
- [ ] 옛 초대 링크 `…/travel-app/shared.html#invite=…`가 새 주소의 같은 경로로 열림
- [ ] 새 주소 첫 화면에 "다시 로그인 · 홈 화면 다시 추가 · 알림 다시 켜기" 안내 1회
- [ ] 가족 3명 로그인 → 개인 여행·세줄일기 복원, 함께 여행·길동무 그대로
- [ ] 홈 화면 옛 아이콘 삭제 → 새 주소로 다시 추가 → 아이콘으로 열기·로그인
- [ ] 비밀번호 재설정 메일 링크가 새 주소로 열림
- [ ] 모임 알림을 쓰던 사람은 마이에서 알림 다시 켜기 → 테스트 알림 수신
- [ ] 카카오톡으로 새 주소 보내 미리보기 확인

## 6. 대표 페이지 링크 (ChatGPT, 5단계 통과 후)
이 PR의 `icheong-home/index.html`(링크 4곳 → `https://trip.icheong.com/…`)을 `icheong-home` 저장소 루트에 복사해 커밋.

## 되돌리기
`travel-app` Settings › Pages › Custom domain을 비우고 저장(→ main의 CNAME 파일 삭제 커밋이 생김) → 옛 주소로 즉시 복귀.
Supabase Site URL도 옛 주소로 되돌린다. 새 주소에서만 만든 개인 기록은 서버 백업을 통해 옛 주소에서 로그인하면 복원된다.

## 이사 뒤 정리 (1~3개월 뒤, 별도 PR)
- Supabase Redirect URLs에서 옛 주소 제거
- `domain-move.js`의 옛 주소 안내 제거
- `travel-app` 저장소 이름 변경·삭제, GitHub 계정 이름 변경 금지(옛 주소 자동 이동이 끊김)
