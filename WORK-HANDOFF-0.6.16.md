# 이청 TRIP 0.6.16
사용자 실기기 캡처에서 0.6.15의 별도 공동 여행 생성 절차 및 긴 설정 화면이 사용성 문제로 확인됨.
- groups.js: 모임 최초 진입 시 travel_group_workspace 호출, 별도 여행 생성 양식 제거, 기존 여행 선택 보존, 6개 기능 바로가기, 접힌 모임 설정.
- shared.js: 선택 기능만 표시, PDF 직접 열기, 정산 문자 버튼 경비 영역에 이동.
- app.js: 홈 중복 공동 기능 메뉴 축소.
- 운영 DB migration travel_group_default_workspace 적용 완료. db-drafts/group-workspace.sql 재실행 금지. 그룹 행 잠금, 세션·멤버십·생성권한 확인, 기존 기록 및 휴지통 보존. 자동 생성 기본 유형 friends. 개인 여행 일정/경비 자동 복사하지 않음.
- 자동 테스트 성공: https://github.com/logincj74-bit/travel-app/actions/runs/47627264856. 문법 및 정적 연결 검사이며 실기기·실제 회원 RPC 테스트 미완료. 비로그인 함수 실행권한 없음 확인.
- 기존 0.6.15 인계서의 잔여 항목(일기·사진·대화 휴지통, 경비 상세 알림, 실제 SMS/PDF 확인) 유지.
- 다음 작업: 실제 기존 모임 진입, 일반회원 동일 메뉴, SMS/PDF 확인, UX 개선.
