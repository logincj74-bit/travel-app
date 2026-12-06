# 0.6.19 여행 보관함
- 개인 여행: 종료일 경과 시 앱 실행/홈 복귀에서 completedAt 설정, 수동 마무리, 보관함 열람·경비·PDF·휴지통·재개. 기존 localStorage 데이터 유지. 일기는 날짜별 저장이며 여행별 분리 미구현.
- 공동 여행: travel_trip_completion RPC와 completed_at/planned_end 컬럼 적용. 모임장/여행장만 종료일·마무리·재개 설정. 조회 시 자동 완료, 목록에서는 종료일 기준 완료 분류. 기존 공동 여행은 종료일을 수동 설정해야 자동 보관됨. DB migration travel_trip_completion_status 이미 적용.
- 자동 테스트 성공 https://github.com/logincj74-bit/travel-app/actions/runs/47644457993 (문법, 정산 1000사례, PDF 구조, UI 정적 연결, 개인 보관 날짜 및 기록 보존). 실제 회원 RPC 및 아이폰 실기기 테스트 미실행. 이전 인계서 잔여 항목 유지.
