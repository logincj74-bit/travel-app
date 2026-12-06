# 이청 TRIP 0.6.13 — Work 인계서
작성일: 2026-12-06 (한국시간)
운영 주소: https://logincj74-bit.github.io/travel-app/
기준 main: 39f8eb630592f320385306ea62e3593d3837e519 (v0.6.12)
개발 브랜치: resume-v0.6.13
## 유지 원칙
기존 사이트, Supabase 운영 프로젝트(uuyqhqeautyfveprfjxb), 회원·여행·모임·사진·대화 기록 보존. 기존 Work의 미배포 파일로 최신 브랜치를 덮어쓰지 말 것. 운영 서버의 기존 테이블과 RPC를 재사용했으며 이번 작업에서 DB 변경 없음.
## 구현
- groups.js: 본인 메시지 나에게만/모두 삭제, message-visibility 조회로 화면 동기화.
- shared-expenses.js/shared.js: 공유 여행 경비 등록·수정·삭제, 통화별 최소 단위 균등 분담, 수취인별 비용 청구, 청구받은 회원의 입금 표시/취소. 기존 travel_shared_action의 expenses, expense-save, expense-delete, expense-claim, expense-paid 사용.
- shared-report.js/travel-pdf.js: 1~31일 기록 조회, 대표 사진 선택, A4 이미지 기반 PDF 직접 생성, 다운로드 및 지원 기기 Web Share 파일 공유. 브라우저 인쇄도 유지. 청구 메시지 제외. 개인 이름/결제자 표시가 포함됨. 개인 여행(localStorage) 보고서는 별도 확장 대상.
- groups.html/shared.html/sw.js: v0.6.13 캐시 및 스크립트 연결.
## 확인
GitHub Actions https://github.com/logincj74-bit/travel-app/actions/runs/47617069053 성공: 문법, 정산 1000개 사례, 원화/외화 반올림, HTML 이스케이프, PDF xref 구조, 캐시 연결. 실제 이미지 PDF 렌더링, iOS 다운로드/공유, 로그인 사용자 2인 실시간 RPC/권한 테스트는 아직 미실행. 테스트 결과를 운영 검증으로 오인하지 말 것.
## 후속 검증 우선순위
1. 실제 회원 또는 승인된 테스트 계정 2인으로 메시지 삭제, 인용 삭제 반영, 공동 지출 동시 수정, 타 모임 접근 차단 확인.
2. 청구 수신/입금 표시의 서버 응답과 화면 갱신, 중복 청구, 지급 후 재정산 요구사항 확인. 입금 표시는 은행 송금 확인이 아니며 정산 원장 차감이 아님. 청구 내역은 현재 서버 최근 20건 제한.
3. iPhone/iPad 실제 PDF 생성, 한국어 렌더링, 사진 선택, 파일 공유 확인. PDF는 이미지 기반이라 텍스트 검색 불가.
4. 사용자 설명서 업데이트, 관리자 연결/권한 및 DB 보안 경고 별도 점검. 영상·음성 통화는 기존 중단 상태 유지.
5. 운영 배포 이력은 main 및 Pages Actions에서 확인. 배포 실패 시 기존 버전 보존. Work 복귀 전에 main 최신 커밋을 반드시 읽을 것.
