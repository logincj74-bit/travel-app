# v0.6.55 — 회원 검색 및 문자 초대

기준 main: 0a08a233052df80da7315890323c84b856137f06 (v0.6.54). 개발 브랜치 premium-v0.6.55. **main 병합과 운영 배포, 서버 SQL 적용은 ChatGPT 담당.**

> **상태 갱신 (v0.6.57 작업 중, 2026-12-08):** ChatGPT가 이 SQL을 운영 Supabase(`uuyqhqeautyfveprfjxb`)에 migration `invite_member_sms_v0655`로 적용했고 v0.6.56과 함께 정식 배포했다(인계 문서 기준). 아래 "운영 미적용" 표현은 작성 당시 상태다. 같은 SQL을 다시 적용하지 않는다.

## 변경
- 새 파일 `member-invite.js`. 검색 → 회원 선택 → 초대 링크 생성 → 문자 앱 열기 순서로 동작한다.
  - 실명·닉네임 검색(정확히 일치)과 전화번호 검색(하이픈 유무 정규화)을 지원한다.
  - 결과는 서버에서 최대 10명만 받는다. 번호는 `010-****-1234`로 가리고, 같은 이름이 여러 명이면 안내한다.
  - 검색 중, 결과 없음, 미동의, 횟수 제한, 권한·서버 오류 상태를 따로 안내한다.
  - 문자 링크: Android는 `sms:번호?body=`, iPhone·iPad(데스크톱 UA와 터치 포함)는 `sms:번호&body=`. 전송은 사용자가 문자 앱에서 직접 누른다. 유료 SMS는 쓰지 않는다.
  - iOS에서 누를 때 문구를 클립보드에 복사한다. 문구 복사, 링크 복사, 공유하기 버튼도 있다.
  - 문구는 인계 문서의 템플릿을 그대로 쓴다. 모임은 "'모임명' 모임에 초대합니다 / 모임 참여를 신청"으로 바꾼다.
  - 전화번호 검색 결과가 없으면 이름을 적어 그 번호로 비회원 초대 문자를 보낼 수 있다.
  - 같은 사람에게는 만든 링크를 다시 쓴다(중복 토큰 생성 방지).
  - 서버 함수가 없으면(PGRST202·404) 패널을 숨기고 기존 링크 초대만 남긴다. 그래서 SQL보다 앱을 먼저 배포해도 된다.
- 적용 위치
  - 함께 여행 › 이 여행에만 초대 (`shared.js`): 여행장, 모임에 연결되지 않은 여행만.
  - 길동무 › 모임 설정 › 회원 찾아 초대 (`groups.js`): 기존 앱 알림 초대 검색은 "문자 없이 앱 알림으로만 초대" 안으로 옮겨 그대로 유지했다. 새 패널에도 "문자 없이 앱 안에서 초대 보내기" 버튼이 있다(기존 `travel_member_directory` invite).
  - 길동무 › 초대와 참여 승인 (`groups.js`): 새 패널을 추가했고, 기존 링크 초대·승인·보낸 초대는 그대로다.
  - 승인 방식은 바꾸지 않았다. 링크로 들어오면 기존처럼 여행장·모임장 승인이 필요하다.
- 15초 자동 새로고침은 패널에 결과가 있는 동안 화면을 다시 그리지 않는다(`.member-invite[data-active]`). 다시 그려도 상태는 보존된다.
- `account-native.js`: 계정 화면에 "초대 문자 받는 사람에 내 휴대폰 번호를 넣어도 돼요" 체크박스를 추가했다. 서버 함수가 없으면 숨는다. 회원가입 화면에는 넣지 않았다.
- `premium.css`: 패널 스타일과 다크 모드. 버전 v0.6.55로 올리고 sw.js 캐시 목록에 `member-invite.js`를 추가했다. 아이콘은 v0.6.47 그대로.
- 문서: README 사용 설명 절, `db-drafts/SERVER-CHANGES.md`.

## 서버 변경 (작성 당시 운영 미적용 → 이후 ChatGPT가 `invite_member_sms_v0655`로 적용)
- SQL: `db-drafts/invite-member-sms.sql`. Claude는 운영 Supabase에 아무것도 실행하지 않았다.
- 바뀌는 것
  - `travel_shared.directory.sms_invitable boolean not null default false` 추가. 기존 행은 false이고 값을 지우거나 바꾸지 않는다.
  - `travel_shared.invite_sms_log` 추가: 횟수 제한 기록용. RLS를 켜고 직접 권한은 주지 않는다.
  - 내부 함수 `travel_shared.invite_owner_check`, `travel_shared.invite_target_open`: 실행 권한 없음.
  - 공개 함수(authenticated만 실행): `travel_invite_member_search`, `travel_invite_member_prepare_sms`, `travel_invite_contact_consent`.
- 보안
  - 모든 함수가 `security definer`에 `search_path=''`이고, PUBLIC·anon·authenticated에서 revoke한 뒤 authenticated에만 grant한다.
  - 세션 ID 확인과 익명 차단을 한다.
  - 여행장 확인: 휴지통(`archived_at`)이 아니고 `room is null`인 여행만. 모임장 확인: 휴지통이 아닌 모임만.
  - 본인, 기존 참여자, 여행장·모임장은 결과에서 뺀다. `searchable=true`인 회원만 찾는다.
  - 입력 uuid와 전화번호 형식을 검증한다.
  - 횟수 제한: 검색은 분당 12회(기존 `search_attempts` 공유). 문자 준비는 보내는 사람 기준 1시간 20회, 받는 사람 기준 하루 5회.
  - 전체 번호는 `prepare_sms`에서 특정 대상 1명, 그리고 `sms_invitable=true`일 때만 준다.
  - 전화번호 검색은 여행장이 직접 입력한 번호를 앱이 쓰고, 서버는 가린 번호만 돌려준다.
- 기능만 끄기: SQL 파일 끝의 `revoke execute ... from authenticated` 3줄. 앱은 자동으로 기존 링크 초대로 돌아간다.
- 완전 되돌리기: 같은 파일 끝의 `drop` 문. 동의 값과 기록이 사라지므로 필요할 때만 쓴다.
- 적용 전 운영에서 `members(trip, member)`, `group_members(room, member)`, `directory` 컬럼 이름을 확인한다. 이 셋은 인계 문서 기준이며 실제 정의는 저장소에 없다.

## 검증 (실제로 한 것)
- `node tests/release-0.6.13.mjs`: 49개 PASS. 새 검사 1개가 다루는 것:
  - 템플릿 정확 일치
  - iOS·iPad·Android 문자 URI와 본문 왕복 인코딩
  - 스크립트 순서와 sw 캐시
  - 기존 링크·앱 초대 유지
  - 새로고침 보호
  - 동의 체크박스
  - SQL의 grant·revoke·search_path·세션 검사, drop·delete가 주석에만 있는지
- 로컬 PostgreSQL 16(운영 아님)에 auth와 travel_shared 모의 스키마를 만들고 SQL을 적용해 확인한 것:
  - 정확 일치, 부분 일치 거부
  - 하이픈 번호, 검색 비허용·본인·기존 참여자 제외
  - 휴지통 여행, 남의 여행, 잘못된 세션, 익명, anon 실행, 로그 테이블 직접 읽기 모두 거부
  - 미동의 회원의 번호 요청 거부, 검색 13회째와 문자 준비 5회 제한
- Playwright 모의 서버(iPhone 15 Pro, Pixel 7, iPad Pro 11)에서 확인한 것:
  - 검색, 동명이인 안내, 선택 → 링크(`shared.html#invite=`, `groups.html#invite=`) → 문자 href
  - 미동의 회원(번호 조회 안 함), 서버 동의 거부 시 대체 흐름, 전화번호 검색(서버 번호 조회 안 함), 비회원 번호
  - 잘못된 번호 안내, 16초 뒤 상태 유지, 함수 없음 시 패널 숨김과 기존 링크 초대 동작
  - 모임 두 위치, 앱 안 초대, 다크 모드, 가로 넘침 없음(393·412px), 페이지 오류 없음
  - 계정 동의 저장
- 기존 7개 화면 모의 렌더링에서 페이지 오류 없음.

## 미검증
- 운영 Supabase에 SQL을 적용하지 않았고 운영 테이블 구조와 대조하지 않았다.
- 실제 iPhone·iPad·Android 기기의 문자 앱 연결(수신자·본문 채움), iOS PWA 단독 실행 모드의 `sms:` 동작은 확인하지 않았다.
- 실제 계정으로 초대 → 참여 신청 → 승인 전 과정은 확인하지 않았다.
- 초대 토큰을 대상 계정에 묶는 기능은 구현하지 않았다. `invites` 정의가 저장소에 없어 기존 링크를 깨지 않고 바꿀 수 없다. 승인 단계가 완화책이다.
- 회원가입 화면에서 문자 동의를 받지 않는다. 가입 후 계정 화면에서 켜야 한다.

## 데이터 영향과 배포 순서
- 앱 배포만 하면 데이터 변화가 없다(새 패널은 숨김).
- SQL을 적용하면 컬럼 1개(기본 false)와 테이블 1개가 추가된다. 기존 회원 데이터는 삭제하거나 초기화하지 않는다.
- 배포 순서
  1. PR CI를 확인한다.
  2. main에 병합한다(--no-ff, 강제 push 금지).
  3. Pages 배포를 확인한다.
  4. 프로젝트 ID `uuyqhqeautyfveprfjxb`를 확인한다.
  5. 운영 컬럼을 대조한다.
  6. `invite-member-sms.sql`을 적용한다.
  7. 파일 끝의 확인 쿼리로 anon 권한이 false인지 확인한다.
  8. 테스트 계정 2개로 동의를 켜고, 검색 → 문자 → 링크 참여 → 승인 과정을 실기기에서 확인한다.
- 복구
  - 앱: 병합 커밋을 `git revert`한다.
  - 서버: revoke 3줄로 기능을 끈다. drop은 필요할 때만 한다.
