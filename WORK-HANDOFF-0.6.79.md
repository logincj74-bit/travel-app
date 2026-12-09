# WORK-HANDOFF 0.6.79 — 공동 일기 대표 사진 촬영·변경·삭제, 날짜 입력 넘침

- 기준: main 9e48e77 (v0.6.78) / 브랜치 `premium-v0.6.79` / PR #63 https://github.com/logincj74-bit/travel-app/pull/63
- **운영 DB는 바꾸지 않았다.** 새 SQL 1개(`db-drafts/diary-photo.sql`)만 ChatGPT가 적용한다. Edge Function·Auth 변경 없음.

## 1. 변경
| # | 요구 | 구현 |
|---|---|---|
| 1·2 | 사진 아래 촬영·변경·삭제, 여행 대표 사진과 같은 디자인 | 공동 일기 사진 바로 아래 `사진 촬영 · 사진 변경 · 사진 삭제`(사진 없으면 `사진 촬영 · 사진 추가`). 여행 대표 사진과 같은 `trip-cover-controls` 둥근 진녹색 버튼(44px, 흰 글자), 세 칸 같은 너비. 예전 파일 선택 폼은 없앰 |
| 3 | 카메라 또는 보관함 | `사진 촬영` = `capture="environment"`(바로 카메라), `사진 변경/추가` = 보관함(휴대폰에서는 카메라도 고를 수 있음) |
| 4 | 저장 성공 뒤 교체, 실패·취소 시 유지 | 사진 압축 → 서버 저장(기존 `travel_shared_action('photo')`, 한 번에 교체) 성공 뒤에만 화면 갱신. 선택 취소·읽을 수 없는 사진·서버 오류·권한 없음이면 아무것도 보내지 않거나 기존 사진 그대로 + "기존 사진은 그대로예요" 안내 |
| 5 | 삭제 확인 | "2026-12-20 공동 일기의 대표 사진을 삭제할까요? 이 날짜의 사진만 지워지고, 일기 글과 다른 날짜 사진은 그대로예요." 취소하면 호출 없음 |
| 6 | 그 날짜 사진만 | 새 함수 `travel_diary_photo('delete')`는 `travel_shared.photos`의 (여행, 날짜) 한 행만 삭제. 일기 글(notes)·다른 날짜·다른 여행은 건드리지 않음 |
| 7 | 서버 반영·참여자 화면 | 서버에 저장·삭제. 다른 참여자 화면은 기존 15초 자동 새로 고침으로 같아짐(사진 상태도 비교 대상에 넣음) |
| 8 | 서버 권한 검증 | 기존 규칙 그대로: 사진이 없으면 참여자 누구나 추가, 있으면 **올린 사람 또는 여행장**만 변경·삭제. 저장은 기존 서버 함수가, 삭제는 새 함수가 확인. 참여자 확인(모임 여행=모임장·모임원, 일반=여행장·참여자), 보관된 여행·모임 거부, 살아 있는 세션 확인. 권한 없는 사람에게는 버튼 대신 "사진을 올린 사람과 여행장만 바꾸거나 지울 수 있어요" |
| 9·10 | 날짜 입력 넘침 (함께 여행·길동무) | `shared.css`(shared.html·groups.html 공통): 모든 날짜·시간 입력 `display:block; width:100%; min-width:0; max-width:100%; appearance:none`, 날짜 값 왼쪽 정렬, 카드 안 요소 `min-width:0`. 이미 여행 시작·종료일에 쓰던 방식(premium.css trip-period-grid)을 일기 날짜, 여행 종료일, 일정 날짜, 길동무 일정 추가 대화상자 날짜·시간까지 넓힘 |

- 서버 함수 적용 전에도 앱은 동작: 상태 함수가 없으면 **삭제 버튼만 숨기고**(가짜 버튼 없음) 촬영·변경은 기존 서버 규칙으로 동작
- 버전 0.6.79 (모든 `?v=`, sw.js VERSION, trip-subnav.js)

## 2. 서버 (저장소에만 있음)
- `db-drafts/diary-photo.sql`: 새 함수 `public.travel_diary_photo(jsonb)` 1개
  - `state` → `{day, exists, can_change, can_delete}` / `delete` → `{deleted}`
  - security definer, search_path '', authenticated만 실행(anon·public 회수)
  - 기존 표·함수 변경 없음
- `db-drafts/SERVER-CHANGES.md`에 기록

## 3. 운영 적용 순서 (ChatGPT)
0. 대상 `uuyqhqeautyfveprfjxb` 확인(청라학원 아님). 읽기 확인:
   `select column_name, table_name from information_schema.columns where table_schema='travel_shared' and table_name in ('photos','trips','members','groups','group_members') order by 2,1;`
   → photos(trip, day, member, photo), trips(id, owner, room, archived_at), members(trip, member), groups(id, owner, archived_at), group_members(room, member) 있는지. 다르면 중단
   `select count(*) from travel_shared.photos;` 기록
1. SQL Editor에서 `db-drafts/diary-photo.sql` 실행 → 끝의 확인 쿼리
2. PR 병합 → Pages 배포 확인(sw VERSION v0.6.79)
- 순서가 바뀌어도 오류 없음(함수 전에는 삭제 버튼만 안 보임)

## 4. 운영 확인 (테스트 여행만)
1. 테스트 공동 여행에서 A가 오늘 사진 추가 → B 화면에 15초 안에 보임
2. B(사진 안 올린 참여자): 버튼 대신 안내 문구. A·여행장: 촬영·변경·삭제
3. A가 변경 → 새 사진, 다른 날짜 사진 그대로. 선택 취소 시 그대로
4. A가 삭제 → 확인창 → 그 날짜 사진만 사라지고 일기 글 그대로, B 화면도 사라짐
5. **아이폰 Safari·홈 화면 앱에서 일기 날짜·일정 날짜·길동무 일정 추가 날짜 입력이 카드 안에 있는지**
6. `select count(*) from travel_shared.photos` 변화가 테스트한 만큼만인지

## 5. 자동 검사 (로컬, 이 브랜치)
| 검사 | 결과 |
|---|---|
| `node tests/release-0.6.13.mjs` | 통과 (v0.6.79 연결 검사 추가) |
| `tests/sql/diary-photo.test.cjs` (신규) | 21 passed — 권한(올린 사람·여행장·다른 참여자·비참여자·비회원·끝난 세션), 그 날짜만 삭제, 일기 글·다른 날짜 유지, 모임 여행, 보관된 여행·모임 거부 |
| `node tests/diary-photo-checks.cjs` (신규) | 92/92 |
| 기존 검사 | password-edge 29, recovery-edge 21, SQL 45·47, password-checks 246/246, browser-checks 215/215, recovery-e2e 70/70 (비밀번호 복구 기능 유지) |

## 6. 화면 검증 (Chromium 에뮬레이션, 실기기 아님)
- 기기: iPhone SE, iPhone 15 Pro, Pixel 7, Galaxy S9+, iPad Mini, iPad Pro 11, Desktop Chrome, Desktop HiDPI / 라이트·다크
- 버튼 3개가 사진 아래, 같은 버튼 모양, 가로 넘침 없음, 날짜·시간 입력이 카드 안, 콘솔 오류 없음
- 변경(보관함·카메라 입력), 저장 실패·선택 취소·읽을 수 없는 사진 시 유지, 삭제 확인(취소·확인), 그 날짜만 삭제, 다른 참여자 화면 자동 반영, 권한 없는 회원 버튼 없음 + 화면 우회 호출도 서버 거부, 여행장 권한, SQL 적용 전 삭제 버튼 숨김, 길동무 여행 상세, 길동무 일정 추가 대화상자

## 7. 미검증 (중요)
- **날짜 입력 넘침은 Chromium에서 재현되지 않음**: 고치기 전 CSS로도 Chromium 검사는 통과했다. 아이폰 Safari(WebKit)의 날짜 입력 고유 너비 문제로 보이며, 이미 여행 시작·종료일에서 쓰던 CSS 방식을 모든 날짜·시간 입력에 넓혔다. **실제 아이폰에서 확인 필요**
- 실기기 카메라 촬영·사진 보관함 선택(아이폰·안드로이드)
- 운영 서버의 실제 권한 동작(로컬 PostgreSQL 모의 표로만 검사), 15초 자동 반영의 실기기 확인

## 8. 롤백
- 앱: 병합 커밋 revert
- 서버: `drop function if exists public.travel_diary_photo(jsonb);` (사진 데이터 영향 없음. 앱은 삭제 버튼만 숨김)
