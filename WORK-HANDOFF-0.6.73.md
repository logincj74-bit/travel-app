# v0.6.73 생존 키트 13개국 · 내 여행 메뉴 안내 · 이동 동작 자동 검사 (개선 3단계, 약점 3개)

기준: premium-v0.6.72(PR #53, 미병합) 위에 쌓음. 브랜치 premium-v0.6.73. PR #54 https://github.com/logincj74-bit/travel-app/pull/54. **#52 → #53 → 이 PR 순서로 병합할 것.** 서버 SQL 없음.

## 보완한 약점
1. 콘텐츠 깊이(생존 키트 4개국) → 13개국 + 직접 입력 여행지 자동 인식 + 맞춤 준비물·통화 기호
2. 메뉴 구조가 처음엔 헷갈림 → 내 여행 하위 메뉴 아래 메뉴 안내(한 번), 마이에서 다시 보기
3. 유지보수·검증(옛 스와이프 검사가 v0.6.70 동작과 안 맞음) → 실제 브라우저에서 방문 기록 기반 이동을 검사하도록 교체(CI)

## 변경 파일
data.js(kits 10개 추가, destinations, places 4개), app.js(matchCountry·countryKey, 맞춤 준비물, 통화 기호, 마이 메뉴 안내), menu-guide.js(신규), premium.css,
index.html·shared.html·groups.html·sw.js(menu-guide.js), 버전 0.6.73, tests/release-0.6.13.mjs, tests/browser-checks.cjs, README.md, BETA-CHECKLIST.md, db-drafts/SERVER-CHANGES.md

## 확인 필요(콘텐츠)
긴급번호·전압·시차·입국 준비(ESTA, 영국·호주 ETA, 괌 무비자 45일)는 작성 시점 공개 정보 기준. 배포 전 외교부 해외안전여행(0404.go.kr)에서 한 번 더 확인 권장.

## 미검증
실기기(BETA-CHECKLIST.md 5·6절), iPhone 홈 화면 앱의 가장자리 뒤로 제스처와 앱 스와이프의 겹침.
