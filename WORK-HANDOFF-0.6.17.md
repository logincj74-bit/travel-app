# 이청 TRIP 0.6.17
- 비용 청구 내역 삭제 및 휴지통 이동, 복원, 모임장 영구삭제와 일괄삭제 구현. 기존 지출 원장 유지. 청구와 결제 상태를 함께 보관. 발신자 또는 모임장만 삭제 가능.
- 운영 DB migrations travel_claim_recoverable_trash, travel_claim_sender_visibility 이미 적용. db-drafts/claim-trash.sql 및 claim-sender-visibility.sql 재실행 금지.
- 정산 문자 팝업 모바일 세로 정렬, 입력창 크기 통일, 원화 한글 표기, 회원 선택 시 자동 번호 조회, 단일 문자 보내기 버튼, 작은 복사 보조 메뉴. OS 최종 전송 확인 필요. iOS 본문 자동 입력은 보장되지 않음.
- 자동 테스트 성공: https://github.com/logincj74-bit/travel-app/actions/runs/47634519945 (문법, 정산, PDF 구조, 정적 UI 연결). 실제 회원 권한/복원/SMS/아이폰 UI 실기기 테스트 미실행.
- 기존 회원·여행·청구 기록 임의 삭제 없음. 이전 인계서의 잔여 기능 및 검증 항목 유지.
