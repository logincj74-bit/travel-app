# WORK-HANDOFF 0.6.82 — 사진 저장 구조 개선(Supabase Storage, 새 사진부터) + Resend 운영 기록

- 기준: main f72cbf961c6405b7abc714bc1aa675269d6185e6 (v0.6.81) / 브랜치 `premium-v0.6.82` / PR #67 https://github.com/logincj74-bit/travel-app/pull/67
- 시작 전 확인: 병합 후 자동 검사 #291(id 48454428068) success, Pages 배포 #99(id 48454426426) success, 운영 sw VERSION v0.6.81
- **운영 결과(2026-12-10, ChatGPT·이청님 보고)**: PR #67 병합 `82e4c279c1eff688ceb1c53e55435360933adee9`, 병합 후 자동 검사 id 48489112406 success, Pages 배포 id 48489110735 success, 운영 sw VERSION v0.6.82.
  `photo_storage_v0682` 적용(버킷 2개 비공개·1MiB·JPEG, 정책 SELECT·INSERT만, 표 RLS, 비회원 실행 차단, 적용 전후 기존 사진 해시 일치). 적용 전에 ChatGPT가 동시 등록 덮어쓰기 방지(커밋 809a05d, 1f588c5)를 보완.
  운영자 실기기 보고 10/10 PASS(아래 9절 중 "실기기 촬영 → 업로드 → 표시"와 "실제 Storage 동작"은 이 범위에서 확인됨. 모든 기기·권한 조합은 아님).
- (작성 당시) 운영 DB·Storage는 바꾸지 않았다. SQL 1개(`db-drafts/photo-storage.sql`)를 ChatGPT가 검토·적용한다. Edge Function·Auth 변경 없음.
- **기존 사진 데이터는 옮기거나 지우지 않는다.** 기존 base64 사진은 그대로 보이고, 새로 올리는 사진부터 Storage에 저장한다.

## 1. 문서 갱신 (2026-12-10 운영 작업 반영)
- 이메일 발송: Gmail SMTP 계획 → **Resend**(`noreply@mail.icheong.com`, `mail.icheong.com` 인증, `smtp.resend.com:465`)로 바뀐 것을 PLAN-v0.7.md 작업 B, WORK-HANDOFF-0.6.81.md 6절, README, SERVER-CHANGES에 반영
- 새 `supabase/templates/README.md`(설정값·DNS 레코드 종류·이력, API Key 제외)와 `supabase/templates/reset-password.html`(운영 메일 템플릿 원본)
- 아이패드 Safari 재설정 성공 기록. 아이폰·안드로이드·다른 기기 로그인 종료·링크 재사용/만료는 **미확인으로 유지**
- Gmail 안내는 현행 문서에서 빼고 이력으로만 남김(Gmail 앱 비밀번호는 다른 곳에서 안 쓰면 삭제 권장)

## 2. 사진 Storage — 범위
| 사진 | 전 | 후 (서버 적용 후) |
|---|---|---|
| 공동 여행 대표 사진 | DB `trip_covers.photo` base64 | `trip-photos/trip/{여행}/cover/{uuid}.jpg`, DB `photo_path` |
| 공동 일기 대표 사진 | DB `photos.photo` base64 | `trip-photos/trip/{여행}/diary/{날짜}/{uuid}.jpg`, DB `photo_path` |
| 프로필 사진 | 기기 localStorage + 개인 백업 base64 | `personal-photos/{회원}/profile/{uuid}.jpg`, 표 `member_photos` → **다른 기기에서도 같음** |
| 길동무 화면 대표 사진 | **이 기기 localStorage에만** | `personal-photos/{회원}/group-cover/{uuid}.jpg`, 표 `member_photos` → **다른 기기에서도 같음** |
| 개인 세줄일기 사진 | 기기 IndexedDB + 개인 백업 | **변경 없음 → v0.6.83**(백업 동기화와 묶여 있어 기존 사진 옮기기와 함께) |

**덮어쓰기 검토**: 공동 일기는 (여행, 날짜)당 대표 사진 1장 구조(기존 표의 기본키)라 날짜별 여러 장이 겹치는 문제는 없지만, 같은 경로를 다시 쓰면 캐시가 꼬이고 업로드 도중 실패 시 기존 사진이 사라질 수 있어 **올릴 때마다 새 uuid 파일 이름**으로 했다. 명세의 `{날짜}.jpg` 단일 경로는 이 이유로 `{날짜}/{uuid}.jpg`로 바꿨다(PLAN-v0.7.md 반영).

## 3. 동작 원칙
- **저장 순서**: 사진 압축 → Storage 업로드(새 파일, `upsert:false`) → `travel_photo`로 경로 기록(서버가 파일이 실제로 있고 내가 올린 것인지 확인) → 성공해야 화면 교체
- **부분 실패**: 업로드 실패 → 아무것도 안 바뀜 / 업로드 성공·경로 기록 실패 → 새 파일은 연결 안 된 채 남고 화면·DB는 기존 사진(운영자 보고서의 `unlinked_over_1_day`로 확인, v0.6.83 정리 함수에서 삭제) / 서명 주소 실패 → "사진을 불러오지 못했어요" 안내(빈 사진으로 오인해 '추가'로 바뀌지 않음)
- **삭제·교체**: 앱은 Storage 파일을 고치거나 지울 수 없다(정책 없음). 바꾸거나 지운 파일·행이 지워진 파일은 `retired_photo_objects`에 기록만 → 승인 후 정리(v0.6.83)
- **보기**: 비공개 버킷, 1시간 서명 주소, 경로별로 기억(55분)해 15초 자동 새로 고침 때 다시 받지 않음. 화면 비교도 주소가 아닌 경로로
- **기존 사진 호환**: 경로가 없으면 기존 base64 표시. 옛 앱(캐시된 이전 버전)이 base64로 저장하면 트리거가 경로를 비워 최신 사진이 보이게 하고, 그 파일은 정리 목록으로
- **서버 적용 전**: `travel_photo` 함수가 없으면 앱은 완전히 기존 방식(base64)으로 동작 — 자동 검사로 확인
- **PDF**: Storage 사진은 받아서 그림 데이터로 넣음(기존 base64 사진도 그대로)
- 사진 변경·삭제·휴지통·복원 기존 기능 유지(공동 일기 삭제는 기존 `travel_diary_photo` 그대로, 경로 파일은 트리거가 정리 목록에 남김)

## 4. 권한 (기존 규칙 그대로, 서버에서 확인)
| 대상 | 보기 | 올리기·바꾸기 | 지우기 |
|---|---|---|---|
| 공동 여행 대표 사진 | 참여자(보관된 여행 포함) | 여행장(모임 여행은 모임장), 보관 아님 | 같음 |
| 공동 일기 사진 | 참여자 | 사진 없으면 참여자 누구나 / 있으면 올린 사람·여행장, 보관 아님 | 기존 travel_diary_photo 규칙 |
| 프로필·길동무 화면 사진 | 본인만(운영자도 못 봄) | 본인만 | 본인만 |
- 비회원·비참여자·끝난 세션 거부, 경로 모양(uuid 파일명)·경로 조작 거부, 남이 올린 파일 경로로 기록 거부, 다른 날짜 폴더 파일 거부
- 새 표 2개 RLS on·권한 없음, 내부 도우미 함수는 회원이 직접 실행 불가(정책용 참·거짓 함수 2개만 실행 가능)

## 5. 서버 초안 `db-drafts/photo-storage.sql` (다시 실행해도 안전)
1. 버킷 `trip-photos`·`personal-photos`(비공개, 1MB, image/jpeg) — 이미 있으면 건너뜀
2. 열: `trip_covers.photo_path`, `photos.photo_path`, `photos.photo_updated_at` + 두 표의 `photo` NOT NULL 해제(경로만 있는 새 행 허용, 기존 값 변경 없음)
3. 표: `travel_shared.member_photos`, `travel_shared.retired_photo_objects`
4. 도우미 함수 6개, Storage 정책 2개(`travel photos read`=SELECT, `travel photos upload`=INSERT), 트리거 4개(옛 앱 호환 2, 행 삭제 시 정리 목록 2)
5. 함수 `public.travel_photo(jsonb)`(authenticated), `public.travel_photo_storage_report()`(운영자만, 읽기 전용 보고)

## 6. 적용 순서 (ChatGPT)
0. 대상 `uuyqhqeautyfveprfjxb` 확인(청라학원 아님). 읽기 확인:
   - `select column_name, is_nullable from information_schema.columns where table_schema='travel_shared' and table_name in ('trip_covers','photos') order by table_name, ordinal_position;` — trip_covers(trip, photo, updated_at), photos(trip, day, member, photo) 확인. 다르면 중단
   - `select count(*), count(photo) from travel_shared.trip_covers; select count(*), count(photo) from travel_shared.photos;` 기록
   - `select id from storage.buckets;` (같은 이름 버킷이 있으면 설정 확인 후 진행)
   - `select policyname from pg_policies where schemaname='storage' and tablename='objects';` (기존 정책 기록)
1. SQL Editor에서 `db-drafts/photo-storage.sql` 실행 → 파일 끝 확인 쿼리(버킷 비공개·1MB, 정책 SELECT·INSERT 2개, 사진 수 변화 없음)
2. PR 병합 → Pages 배포(sw VERSION v0.6.82)
- 순서가 바뀌어도: SQL 전 배포 → 기존 방식으로 동작 / SQL만 먼저 → 옛 앱은 기존 방식, 영향 없음
- **실제 데이터 이전·파일 삭제는 이번에 없음**(v0.6.83, 별도 승인)

## 7. 운영 확인 (테스트 여행·테스트 계정)
1. 여행장: 테스트 공동 여행 대표 사진 바꾸기 → 보임 → Storage `trip-photos/trip/{id}/cover/`에 파일 1개, `trip_covers.photo` NULL·`photo_path` 기록
2. 참여자 B: 같은 사진 보임 / 대표 사진 버튼 없음
3. 공동 일기 사진 추가 → B 화면에 15초 안에 보임 / B는 남의 사진 바꾸기 버튼 없음
4. 사진 삭제 → 그 날짜만 사라짐, `retired_photo_objects`에 1건
5. 기존(base64) 사진이 있던 날·여행은 그대로 보임
6. 프로필 사진 바꾸기 → 다른 기기에서 로그인해도 같은 사진 / 길동무 화면 대표 사진도 같음
7. 여행 PDF에 새 사진 포함
8. 운영자: `select public.travel_photo_storage_report();`(운영자 계정 세션에서) 또는 SQL Editor에서 파일 수·용량 확인
- 실기기: 앱 안 "📋 이 기기 점검" + 위 1~7

## 8. 자동 검사 (로컬)
| 검사 | 결과 |
|---|---|
| sql/photo-storage(신규) | 48 passed — 실제 정책을 가짜 storage 스키마에 적용해 올리기·보기 허용/거부, 파일 고치기·지우기 불가, 경로 기록 검증, 교체·삭제 시 정리 목록, 옛 앱 호환 트리거, 모임 여행·보관 여행, 개인 사진, 운영자 보고, 기존 base64 유지 |
| photo-storage-checks(신규) | 76/76 — 공동 일기(iPhone SE·15 Pro·Pixel 7·iPad Mini·Desktop × 라이트·다크), 서명 주소 재사용, 업로드 실패·경로 기록 실패·서명 실패, 대표 사진, PDF, 서버 준비 전 기존 방식, 프로필(다른 기기 동일·기기에 원본 안 남김·실패 시 유지), 길동무 화면 사진 |
| 기존 검사 | release 통과, password-edge 29, recovery-edge 39, SQL 45·47·11·21, recovery-e2e 77/77, password-checks 247/247, browser-checks 215/215, diary-photo-checks 92/92, device-check-checks 82/82 (기존 기능 유지) |
- SQL 초안 작성 중 **롤백 안내 주석이 실행문으로 바뀌는 실수**를 검사가 잡아 고쳤고, 모든 SQL 초안의 롤백 안내 아래 실행문이 없는지 정적 검사를 추가했다

## 9. 미검증
- 실제 Supabase Storage(서명 주소 형식·CORS·업로드 응답)와 정책 동작: 로컬은 가짜 storage 스키마·가짜 API
- 실기기(아이폰·안드로이드·아이패드)에서 카메라 촬영 → 업로드 → 표시
- 서명 주소는 1시간 동안 주소를 아는 사람이면 열 수 있음(비공개 버킷의 일반적인 방식). 주소를 공유하지 않도록 화면에 노출하지 않음
- 이메일 재설정: 아이폰·안드로이드·세션 종료·링크 재사용/만료(1절)

## 10. 롤백
- 앱: 병합 커밋 revert → 기존 base64 방식(새로 올린 Storage 사진은 표시 안 됨 — 경로는 DB에 남아 있어 다시 배포하면 보임)
- 서버: 파일 끝 주석의 drop 문(정책·트리거·함수). 열·표·버킷은 남겨도 무해. Storage 파일을 지우려면 먼저 백업
