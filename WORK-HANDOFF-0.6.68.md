# v0.6.68 길동무 메뉴 정리

- 변경: groups.js 길동무 목록(showList)에서 `공동 여행 휴지통`(shared.html?trash=1) 버튼 1개 삭제. 남은 `기존 친구여행 보기` 버튼은 같은 section에 그대로 있어 위·아래 간격이 16px로 동일.
- 유지: 진행 중인 모임 · 새 모임 만들기 · 기존 친구여행 보기 · 모임 보관함 · 모임 초대 알림 · 모임 휴지통.
- 함께 여행의 공동 여행 휴지통(shared.html?trash=1 → 공유 여행 휴지통 화면)과 휴지통 데이터·서버 기능 변경 없음. 서버 SQL 없음.
- 버전 0.6.68: sw.js VERSION, 각 HTML의 ?v=, trip-subnav.js, app.js 버전 표기, 테스트 기대값.
- 검증: tests/release-0.6.13.mjs 60 PASS(신규 1개), 기능 10/10, 스와이프 38/38, Playwright 에뮬레이션(iPhone 15 Pro·Pixel 7, 라이트·다크) 길동무 목록·함께 여행 휴지통 진입, 페이지 오류 0.
- 미검증: 실제 iPhone·Android 기기.
- PR: https://github.com/logincj74-bit/travel-app/pull/49
- 롤백: 병합 커밋 revert(데이터·서버 영향 없음).
