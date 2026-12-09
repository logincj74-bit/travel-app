# v0.6.74 새 주소 trip.icheong.com 이사 준비

기준: premium-v0.6.73(PR #54) 위에 쌓음. 브랜치 premium-v0.6.74. PR #55 https://github.com/logincj74-bit/travel-app/pull/55. **#54 → 이 PR 순서로 병합.** 서버 SQL 없음.
도메인: 운영자가 `icheong.com` 구입 완료. 이청 Trip은 하위 주소 `trip.icheong.com`을 쓴다(`edu.icheong.com` 등은 나중에 교육용).

## 이 PR (지금 배포해도 안전, 주소는 바뀌지 않음)
- domain-move.js(신규): 옛 주소에서 "곧 바뀜·서버 자동 백업 확인" 안내, 새 주소에서 "다시 로그인·홈 화면 다시 추가·알림 다시 켜기" 안내. 각 1회(localStorage).
- index.html·shared.html·groups.html·sw.js 추가, premium.css, 버전 0.6.74.
- tests: 앱 코드에 옛 주소(github.io, /travel-app/) 직접 사용 없음·manifest 상대 경로 확인, 화면 검사 177항목(새 주소 루트에서 회원 화면·백업 동작 포함).
- CNAME 파일은 넣지 않음. 넣는 순간(또는 Pages 설정 순간) 옛 주소가 새 주소로 넘어가므로 아래 전환 순서로 한다.

## 전환 순서 (백업이 쌓인 뒤, 1~2주 권장)
1. [운영자] 구입처 DNS: `trip` CNAME → `logincj74-bit.github.io` (대표 주소 @는 아직 설정하지 않아도 됨)
2. [ChatGPT] GitHub 계정 Settings › Pages › Verified domains에 `icheong.com` 추가(TXT 레코드는 운영자가 DNS에 입력)
3. [ChatGPT] 백업 확인: `select count(distinct owner) from travel_shared.personal_backups;`를 활성 회원 수와 비교
4. [ChatGPT] Supabase › Authentication › URL Configuration: Site URL `https://trip.icheong.com`, Redirect URLs에 `https://trip.icheong.com/**` 추가(옛 주소도 당분간 유지)
5. [ChatGPT] 저장소 Settings › Pages › Custom domain `trip.icheong.com` 저장 → DNS 확인 후 Enforce HTTPS
6. [확인] `https://logincj74-bit.github.io/travel-app/` → `https://trip.icheong.com/` 자동 이동, 새 주소 안내 표시, 로그인 후 개인 기록 복원(BETA-CHECKLIST 7절)

## 되돌리기
Pages Custom domain 비우기 → 옛 주소로 복귀(새 주소에서 만든 기기 기록은 서버 백업으로 옛 주소에서도 복원). 앱 코드는 revert 불필요.

## 알아둘 것
- 브라우저는 새 주소를 다른 사이트로 봄: 로그인·기기 저장소·서비스 워커·푸시 구독이 새로 시작. 서버 백업이 없던 기기 기록은 옮겨지지 않음.
- 옛 푸시 구독은 더 이상 쓰이지 않음(회원이 새 주소에서 다시 켜야 함). 발송 실패하는 옛 구독 정리 여부는 기존 알림 함수 동작 확인 필요.
- 옛 초대 링크는 GitHub의 자동 이동으로 새 주소의 같은 경로·#invite로 열림(전환 후 실기기 확인).

## 미검증
실제 DNS·HTTPS 발급, iPhone 홈 화면 앱의 자동 이동 처리, 메일 링크, 푸시 재구독.
