# 0.6.24 Premium UI 1차
- app.js: 기존 홈/빈 여행/웰컴/개인 여행 상세에 배너, 공동 여행 바로가기 카드, 일정 타임라인, 기존 액션 유지.
- groups.js: 모임 허브 배너와 실제 완료/진행 상태 카드. shared.js: 공동 여행 제목/종료일 배너.
- premium.css: 공통 컬러, 라운드 카드, 실선 버튼, 하단 탭, 다크 테마 변수 및 모바일 규칙. premium-landscape.svg: 외부 요청 없는 추상 풍경 배너. 실제 목적지 사진 아님.
- index/groups/shared HTML 및 sw.js에 신규 자산 연결, 버전 0.6.24. 기존 데이터, RPC, 권한, 앱 메뉴 라우팅 유지. DB 변경 없음.
- 기존 기능 회귀 테스트 및 신규 정적 UI 연결 검사. 실제 화면 브라우저/아이폰 검증 필요. 목업의 사진, 신규 날씨 위젯, 그래프, 신규 아이콘, PDF 표지 선택 등은 아직 구현하지 않음.
- 후속: 공동 경비/정산/채팅, 기록/PDF/보관함 UI, 실제 기기 시각 검증과 스토어 패키징. 이전 인계서 미해결 항목 유지.

## Photography Edition — 2026-12-07
사용자 직접 촬영 사진 20장으로 교체. 영상, 애니메이션 사용 금지. app.js 및 premium.css에 계절별 정적 사진 배경, 앱 재실행 시 교체, 사진 저작자 표기 적용. 외부 영상 생성 워크플로 제거. 사진 패키지 icheong-trip-photos.zip (6,529,002 bytes)은 Chat에서 준비 완료, ZIP 내부 photos/ 경로에 20 JPEG 및 manifest.json 포함. GitHub 바이너리 등록은 아직 미완료: fal 업로드 크레딧 부족 및 Chat 파일 바이트를 GitHub blob 도구로 전달하는 직접 연결 부재. 기존 운영 0.6.23 유지. Work에서 ZIP을 확보한 뒤 해당 브랜치 루트에 압축 해제, 이미지 실제 표시/계절 선택/기존 기능 검증, 영상 잔여 코드 및 자산 정리, 테스트 성공 후 main 병합 및 Pages 배포 확인. 추가 fal 결제 불필요. 기존 DB, 권한, 기록 유지. 사용자에게 복사용 인계문 제공.
## Photography assets 등록 — 2026-12-07
- icheong-trip-photos.zip(6,529,002 bytes)을 브랜치 루트에 압축 해제: photos/ 아래 JPEG 20장(봄 6, 여름 4, 가을 6, 겨울 2, 공통 2)과 manifest.json.
- 파일명이 app.js seasonalPhoto 규칙(photos/{계절}-{번호}.jpg)과 일치. 사진은 서비스 워커가 처음 표시될 때 캐시(설치 시 선캐시 없음).
- tests/release-0.6.13.mjs에 사진 20장 JPEG 여부와 앱이 고를 수 있는 모든 사진 경로 존재 확인 추가.
- 영상 잔여 코드 정리 완료: sw.js .mp4 예외, app.js 빈 motionCleanup, premium.css 영상 주석/미사용 .cinematic-tools·.cinematic-credit 규칙, scripts/prepare-premium-media.py 삭제. 테스트에 영상 잔여 재발 검사 추가.
- 남은 일: 실제 브라우저/아이폰 화면 확인, 테스트 후 main 병합 및 Pages 배포. DB, 권한, 사용자 데이터 변경 없음.
