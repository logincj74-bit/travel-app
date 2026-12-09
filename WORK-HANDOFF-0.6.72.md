# v0.6.72 개인 기록 서버 백업 · 화면 자동 검사 · 실기기 점검표 (개선 2단계, 약점 3개)

기준: premium-v0.6.71(PR #52, 미병합) 위에 쌓음. 브랜치 premium-v0.6.72. PR #53 https://github.com/logincj74-bit/travel-app/pull/53. **PR #52를 먼저 병합한 뒤 이 PR을 병합할 것.**

## 보완한 약점
1. 개인 기록이 휴대폰에만 있음 → 로그인 계정으로 서버 자동 백업, 새 휴대폰에서 복원 (서버 SQL 필요)
2. 서버 정의 8개가 저장소에 없음 → ChatGPT가 기존 `db-drafts/EXPORT-SERVER-DEFINITIONS.sql`(읽기 전용)을 운영에서 실행해 결과를 저장소에 기록
3. 실기기·실제 화면 검증 부족 → 실제 Chromium 화면 검사를 GitHub Actions에 추가(`tests/browser-checks.cjs`), 실기기 점검표 `BETA-CHECKLIST.md`

## 운영 SQL (ChatGPT 적용)
- 파일 `db-drafts/personal-backup.sql`, migration 이름 예 `personal_backup_v0672`, 대상 uuyqhqeautyfveprfjxb(청라학원 아님)
- 신규만: 표 `travel_shared.personal_backups` + 함수 `public.travel_personal_backup(jsonb)`. 기존 표·함수·데이터·권한 변경 없음
- 적용 후 파일 끝 확인 쿼리 5개 실행
- 확인 요청: 회원탈퇴 edge function `travel-self-delete`가 auth.users 행을 삭제하는지(삭제하면 백업도 cascade로 함께 삭제됨)
- 적용 순서는 상관없음. SQL 전 배포 시 마이에 "서버 백업 준비 중", 기기 저장만 계속(오류 없음)
- 되돌리기: `revoke execute ... from authenticated`(기능만 끔) 또는 파일 끝 drop 2줄

## 변경
- personal-sync.js(신규): status → 여행(rev 충돌 시 여행 id별 병합, 이 기기 우선) → 일기(날짜별 savedAt 최신 우선, 사진 Blob↔data URL). 계정별 상태 키 `travel-app-v1:sync:<id>`. 서버 함수 없음/로그인 만료/오류/오프라인/3MB 초과를 상태로 표시. 중지(로그아웃·계정 전환) 후에는 쓰지 않음.
- app.js: save() 후 백업 예약, 서버에서 로그인이 확인된 뒤 시작, clearMember·계정 전환 시 중지, 앱을 내릴 때 즉시 올림. 마이 › 서버 자동 백업 상태·다시 시도, 하단 문구, 모든 데이터 지우기 확인 문구.
- diary.js: 저장 시 savedAt 기록·onSaved 알림, list/get/put/refresh/note 제공, 하단 저장 안내 문구.
- privacy.html 2항(서버 자동 백업)·6항(파기), terms.html 제9조.
- index.html·sw.js personal-sync.js 추가, 버전 0.6.72.
- tests: release 검사 1개 블록 추가(가짜 서버 9개 시나리오), browser-checks.cjs(108항목), CI `browser` 작업.
- README, SERVER-CHANGES, BETA-CHECKLIST.md.

## 미검증
실기기, 운영 Supabase SQL 적용, 탈퇴 시 서버 백업 삭제(edge function 확인 필요), 아주 큰 일기 수(수백 건) 첫 업로드 시간.
알려진 한계: 한 기기에서 영구 삭제한 여행이 다른 기기에 남아 있으면 병합 때 다시 나타날 수 있음(이용약관 제9조에 고지).
