# 이청(以聽) Trip

개인 여행과 함께 여행, 길동무 모임의 일정·준비물·경비·일기를 관리하는 회원제 PWA.

- 운영 주소: https://logincj74-bit.github.io/travel-app/
- 저장소: logincj74-bit/travel-app, 운영 브랜치 main
- 이 문서 갱신 버전: v0.6.51 (개발 브랜치; 정식 배포는 Actions에서 확인)

## 화면과 저장 구조

- index.html, app.js, app.css, premium.css: 홈 및 6개 주요 메뉴. 내 여행 아래 나의 여행 / 함께 여행 / 길동무.
- shared.html, shared.js: 공동 여행, 초대·승인, 일정·준비물·경비·대표 사진·기간. groups.html, groups.js: 모임, 채팅, 모임 여행.
- trip-subnav.js: 공동 여행·모임 하위 메뉴 및 하단 메뉴. page-theme.js: app.js와 동일한 계절별 밝기 전환.
- account.html, account-native.js, auth-client.js: 회원 인증. operator.html, operator.js: 운영자 기능.
- diary.js: 개인 일기. 개인 여행과 개인 길동무 대표 사진은 회원별 기기 내 저장소에 저장한다. 개인 일기는 회원별 IndexedDB를 사용한다. 공동 여행 데이터는 서버 RPC를 사용한다. 개인 데이터의 기기 간 자동 동기화는 보장하지 않는다.
- welcome-photos.js, welcome-settings.json, photos/: 로그인 및 홈 배경 사진. 공통 눈 사진은 로그인에서 순환하고 홈은 계절 사진만 사용한다.
- manifest.webmanifest, sw.js: PWA 설치 및 캐시. 아이콘 버전은 0.6.47이며 그림이 변경될 때만 갱신한다.

## 개발과 배포

1. 최신 main을 확인한 뒤 premium-v0.6.xx 개발 브랜치에서 수정한다. 강제 push 금지.
2. 기존 사이트, 기능, 데이터 및 권한을 보존한다. 서버 변경은 별도 사용자 승인 필수.
3. sw.js VERSION과 기존 버전 참조, trip-subnav.js의 V 및 테스트를 함께 갱신한다. 아이콘 주소는 아이콘 변경 시에만 갱신. 새 JS/CSS는 sw.js의 FILES에 추가.
4. `node tests/release-0.6.13.mjs`를 실행하고 Actions 자동 테스트를 확인한다. 자동 검사와 실기기·실계정 검증은 구분한다.
5. 사용자 승인 후 PR을 main에 병합하고 운영 자동 테스트 및 GitHub Pages 성공을 확인한다.
6. 버전별 WORK-HANDOFF 문서에 변경, 검증·미검증, 서버 변경 및 복구를 기록한다. 서버 RPC 변경은 db-drafts/SERVER-CHANGES.md와 실제 SQL에 기록한다.

## 서버 및 복구

기존 Supabase 운영 프로젝트를 유지한다. 서버 정의와 미기록 RPC 목록은 [서버 변경 기록](db-drafts/SERVER-CHANGES.md)을 참고한다. [정의 내보내기 SQL](db-drafts/EXPORT-SERVER-DEFINITIONS.sql)은 시스템 카탈로그 조회 전용이며 실제 사용자 데이터 행은 읽지 않는다. 운영 서버 정의 내보내기는 아직 확인되지 않았다. 비밀 키 및 개인정보를 저장소에 넣지 않는다.

코드 복구는 승인된 revert 커밋으로 수행한다. 서버 변경이 있었다면 별도 복구 검토와 사용자 승인이 필요하다.

## 설치와 검증

- iPhone: Safari에서 운영 주소 → 공유 → 홈 화면에 추가.
- Android: Chrome에서 운영 주소 → 앱 설치 또는 홈 화면에 추가.
- 기존 홈 화면 아이콘이 갱신되지 않을 수 있다. 앱 제거 전 개인 기기 저장 데이터의 백업 가능 여부를 확인한다. 서버 자료와 로컬 자료는 저장 방식이 다르다.
- 실제 iOS Safari/PWA, 초대 및 승인, 문자·카카오톡 공유, 모임장 여행의 room 응답, 다크 모드 대화상자 검증은 별도로 필요하다. CSP와 스토어 출시 준비도 후속 과제다.
