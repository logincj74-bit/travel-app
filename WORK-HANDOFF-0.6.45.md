# v0.6.45 — 서버 정의 기록 기반과 개발 브랜치 자동 테스트 (Claude, 2026-12-07)

기준: `main` @ `5155d2e` (v0.6.44). 개발 브랜치: `premium-v0.6.45`.
앱 화면과 동작은 바뀌지 않는다. 버전 표기만 0.6.45로 올렸다.

## 변경
1. **서버 정의 기록 기반**
   - `db-drafts/SERVER-CHANGES.md` 추가: 앱이 호출하는 서버 함수 13개, 호출 파일, 저장소 SQL 유무, v0.6.37·v0.6.40 서버 변경 요약, 복구 방법, 서버 변경 이력.
   - 확인 결과 13개 중 8개 함수의 정의 SQL이 저장소에 없다: `travel_trip_cover`, `travel_trip_period`, `travel_shared_action`, `travel_group_action`, `travel_group_notifications`, `travel_member_directory`, `travel_operator`, `travel_collection_action`.
   - `db-drafts/EXPORT-SERVER-DEFINITIONS.sql` 추가: 운영 Supabase에서 함수 정의, 실행 권한, 테이블 열·제약·인덱스, RLS 사용 여부·정책, 테이블 권한, 트리거를 한 번에 조회하는 읽기 전용 SELECT. 데이터 행은 읽지 않는다.
2. **개발 브랜치 자동 테스트**
   - `.github/workflows/travel-release-checks.yml`의 push 대상에 `'premium-v*'` 추가. 기존 목록은 유지.
   - v0.6.26부터 v0.6.44까지 개발 브랜치는 push만으로는 테스트가 돌지 않았다(PR에서만 실행).
3. **회귀 테스트 추가** (`tests/release-0.6.13.mjs`, 38 → 39개)
   - 앱의 모든 `.rpc('travel_*')` 호출 이름이 `SERVER-CHANGES.md`에 기록돼 있어야 통과. 새 서버 함수를 기록 없이 추가하면 실패한다.
   - 내보내기 SQL이 한 개의 SELECT(WITH)문이고 쓰기 명령이 없어야 통과.
   - 워크플로가 `premium-v*` 브랜치에서 테스트를 실행해야 통과.
4. **버전 표기** 0.6.44 → 0.6.45: html 5개, `app.js`, `diary.js`, `sw.js` VERSION, 테스트. 54곳.

## 실제로 검증한 것
- `node tests/release-0.6.13.mjs` (Node 22): 39개 PASS, 종료 코드 0.
- 새 검사 3개에 일부러 문제를 넣어 각각 실패하는 것 확인: 기록에서 함수 하나 삭제, 내보내기 SQL에 `drop table` 추가, 워크플로에서 `premium-v*` 삭제.
- 내보내기 SQL: 로컬 PostgreSQL 16 임시 DB(Supabase 비슷한 최소 구조 + 기존 `db-drafts` SQL 3개 적용)에서 `default_transaction_read_only = on` 상태로 실행해 오류 없이 45행 출력. 함수·권한·열·제약·인덱스·RLS·정책·테이블 권한 8개 항목 결과 확인(임시 DB에 트리거가 없어 트리거 항목은 0행).
- 서버 함수 실패 시 앱 동작(복구 방법의 근거): `shared.js`에서 `travel_trip_cover` 실패 시 대표 사진 없이 기본 배경, `travel_trip_period` 실패 시 기존 일정 추정 날짜 표시로 넘어가는 것을 코드로 확인.
- v0.6.44 운영 상태: 사이트 파일 66개가 `main`과 동일, Actions 테스트·Pages 배포 성공, iPhone 15 Pro 크기 시작 화면 오류 없음.

## 검증하지 않은 것
- 내보내기 SQL을 **운영 Supabase에서는 실행하지 않았다.** 이 세션에 Supabase 접근 권한이 없다. 운영 DB에 있는 실제 객체 이름·트리거·추가 스키마는 실행해 봐야 안다.
- 8개 함수의 실제 정의 내용. 내보내기 결과를 받아야 `db-drafts/`에 기록할 수 있다.
- `SERVER-CHANGES.md`의 v0.6.37·v0.6.40 설명은 인계 문서와 앱 코드에서 확인한 범위다. 실제 서버 정의와 다를 수 있다.
- 실기기(iPhone Safari/PWA) 확인: 이번 버전은 앱 화면 변경이 없다.

## 서버 변경과 복구
- **서버 변경 없음.** Supabase의 테이블, 함수, 권한, RLS, 데이터를 바꾸지 않았다.
- 앱 복구: 이 버전의 병합 커밋을 `git revert`로 되돌리는 커밋을 push한다. 화면 변경이 없어 되돌릴 필요는 거의 없다.
- v0.6.37·v0.6.40 서버 기능을 끄는 방법은 `db-drafts/SERVER-CHANGES.md` 4절 참고(실행 권한 회수만, 테이블 삭제 금지).

## 다음 작업자에게
- 운영 Supabase SQL Editor에서 `db-drafts/EXPORT-SERVER-DEFINITIONS.sql`을 실행하고 CSV를 받아, 8개 함수의 정의를 `db-drafts/<이름>.sql`로 기록한다. 운영에 다시 실행하지 않는다.
- 서버를 바꾸는 버전은 실행한 SQL을 `db-drafts/`에 커밋하고 `SERVER-CHANGES.md`의 표와 변경 이력을 갱신한다. 테스트가 기록 누락을 잡는다.
- 개발 브랜치 이름은 `premium-v0.6.xx`를 유지한다. 그래야 push만으로 자동 테스트가 돈다.
