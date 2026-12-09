# v0.6.71 이용약관 · 개인정보 처리방침 · 가입 동의 · 탈퇴 시 기기 기록 정리

기준: main 686e91f (v0.6.70). 브랜치 premium-v0.6.71. PR #52 https://github.com/logincj74-bit/travel-app/pull/52. 서버 SQL 없음.

## 배포 전 확인 (privacy.html, terms.html)
- 입력 완료: 보호책임자 `이청(以聽) Trip 운영자`, 문의 `logincj74@gmail.com`, 시행일 `2026년 12월 8일` (배포가 늦어지면 두 파일의 data-policy-date를 실제 배포일로 수정)
- `[Supabase 리전]` (privacy.html data-policy-region) — Supabase 대시보드 › Project Settings › General의 Region (예: Northeast Asia (Seoul) ap-northeast-2). 국내가 아니면 국가명을 함께 적을 것
- 채우지 않고 배포하면 처리방침에 대괄호 문구가 그대로 보인다.
- 문구는 실제 코드 동작에 맞춰 작성한 초안이다. 공개 서비스로 운영하기 전 법률 전문가 검토를 권장한다.

## 변경
- privacy.html: 처리 목적, 항목(필수·선택·이용 시·알림·자동 생성), 이 기기에만 저장되는 정보, 보유 기간(탈퇴 시 파기, 다른 회원 모임의 메시지는 남음), 제3자 제공(문자 초대 동의 시 번호 입력), 위탁·국외 이전(Supabase, GitHub, 푸시 서비스, komoot 장소 검색, Google Fonts), 파기, 권리 행사, 만 14세 미만, 안전성 조치, 브라우저 저장소, 보호책임자, 구제 기관, 변경 고지.
- terms.html: 제1–13조(목적, 정의, 게시·변경, 가입(만 14세), 서비스, 회원 의무, 공동 기록, 경비·정산 참고용, 기기 저장 기록, 중단, 탈퇴·제한, 책임 제한, 준거법).
- account-native.js: 가입 필수 동의 3개 + 전체 동의, 미동의 시 가입 요청을 보내지 않음, signUp 메타데이터에 `travel_terms_version: '2026-12'`, `travel_terms_agreed_at`. 탈퇴 시 '이 기기 기록도 삭제'(기본 선택): 그 계정 번호가 붙은 localStorage·sessionStorage 항목과 IndexedDB `travel-diary:<id>` 삭제, 다른 계정 기록 유지.
- app.js: 기존 회원 1회 안내(동의 시 `auth.updateUser`로 판·시각 저장, 계정 전환·로그아웃 시 초기화), 시작 화면·마이에 링크.
- account.html 링크, account.css·premium.css 스타일(라이트·다크), sw.js 캐시에 privacy.html·terms.html, 버전 0.6.71.

## 검증
- tests/release-0.6.13.mjs 65 PASS (신규 1: 처리방침 내용과 코드 일치(장소 검색·글꼴·푸시·가입 항목), 필수 동의 3개·판 기록, 기존 회원 안내, 탈퇴 기기 정리는 이 계정 키만 삭제)
- 기존 기능 10/10
- 스와이프 묶음(v0.6.57 기준): 13/38 실패 — main(v0.6.70)에서도 같은 13개 실패. v0.6.70의 방문 기록 기반 스와이프 변경으로 옛 기대값이 맞지 않는 것이며 이번 변경과 무관(결과 동일).
- Playwright 에뮬레이션 116 항목 통과(iPhone SE·iPhone 15 Pro·Pixel 7, 라이트·다크): 처리방침·약관 화면(넘침 없음, 테마), 가입 미동의 시 요청 없음, 전체 동의 동작, 가입 요청에 판·시각 포함, 기존 회원 안내→동의 저장→다시 묻지 않음, 가입 시 동의한 회원은 안내 없음, 마이·시작 화면 링크, 탈퇴 시 이 계정 기록만 삭제/해제 시 유지, 페이지·콘솔 오류 0
- 미검증: 실기기, 운영 Supabase에서 signUp 메타데이터·updateUser 저장(서버 가입 트리거가 추가 메타데이터 키를 허용하는지 — 일반적으로 무시되지만 운영에서 가입 1회 확인 권장)

## 롤백
병합 커밋 revert. 서버·데이터 변경 없음(계정 메타데이터에 남은 동의 기록 두 키는 그대로 두어도 무해).
