# 이청 TRIP 0.6.14 Work 인계 (2026-12-06)
- 운영 주소 https://logincj74-bit.github.io/travel-app/
- 사용자 실기기 제보: 개인 여행 없는 로그인 모임 회원의 초기 화면에 내 모임 버튼 없음; 안내 카드 3개 클릭 불가; 경비 청구 및 PDF 진입 경로 불명확.
- app.js: 초기 화면/개인 여행 없음/여행 홈 모두 공동 기능 바로가기, 실제 카드 링크, 세션 기반 계정 레이블, 개인 여행 PDF 연결.
- shared.js, groups.js, shared-expenses.js: 공동 여행 선택 후 plan/pack/expenses/claims/report 섹션 이동, 모임 여행별 버튼, 보고서 팝업 중 새로고침 방지.
- diary.js: IndexedDB 개인 일기 날짜별 읽기 API; shared-report.js: 개인 일기는 여행별로 분리된 데이터가 아님을 안내. 개인 PDF에는 선택 날짜 일기와 사진이 포함될 수 있음.
- index.html, groups.html, shared.html, sw.js: v0.6.14 캐시 연결.
- 자동 테스트 성공: https://github.com/logincj74-bit/travel-app/actions/runs/47618623041 (정산, 문법, PDF 구조, 메뉴 연결 정적 검사). 실제 로그인 계정 및 기기 브라우저 검증은 별도 필요.
- DB 및 기존 회원/여행/사진 변경 없음. 기존 Work 코드로 덮어쓰지 말 것. 0.6.13 인계서의 잔여 검증 항목도 유지.