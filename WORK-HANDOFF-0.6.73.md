# v0.6.73 생존 키트 13개국 · 내 여행 메뉴 안내 · 이동 동작 자동 검사 (개선 3단계, 약점 3개)

기준: main 21ee654(v0.6.72 배포 반영)를 병합함. 브랜치 premium-v0.6.73. PR #54 https://github.com/logincj74-bit/travel-app/pull/54. 서버 SQL 없음.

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

## 배포 전 공식 정보 보완 (2026-12-09 KST)
- 괌·사이판 G-CNMI ETA, 미국 ESTA, 영국·호주 ETA 조건을 명확히 표시. 인도네시아 112 지역별 운영, 구급 118·119 안내. 짧고 중의적인 여행지 키워드는 단어 단위로 매칭.
- 공식 근거: https://g-cnmi-eta.cbp.dhs.gov/ ; https://www.gov.uk/eta ; https://southkorea.embassy.gov.au/seol/ETA601.html ; https://www.indonesia.travel/id/en/general-information/staying-safe-in-indonesia ; https://www.0404.go.kr/ . 전체 국가의 실시간 입국 조건을 보장하지 않음.
