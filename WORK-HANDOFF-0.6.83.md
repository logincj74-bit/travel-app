# WORK-HANDOFF 0.6.83 — 개인 세줄일기 사진 서버 저장(Supabase Storage)·기기 간 동기화

- 기준: main 82e4c279c1eff688ceb1c53e55435360933adee9 (v0.6.82, ChatGPT 동시 저장 보완 809a05d·1f588c5 포함) / 브랜치 `premium-v0.6.83` / PR #68 https://github.com/logincj74-bit/travel-app/pull/68
- 범위 결정(이청님, 2026-12-10): ChatGPT의 v0.6.83 인계를 **두 번으로 나눔**
  - **v0.6.83(이번)**: 개인 세줄일기 사진 Storage 저장·동기화, 서버 백업 안 예전 base64 일기 사진 옮기기, 마이 화면 사진 저장 상태
  - **v0.6.84(다음)**: 기존 공동 여행 대표·일기 사진, 예전 프로필·길동무 화면 사진 옮기기(운영자 전용 Edge Function, Dry Run), 운영자 보고 확장, 정리 후보 조사
  - **제외**: 사진 용량·화질 확대(10MB, 4000px, HEIC, 썸네일, 이어 올리기). 버킷 1MiB 그대로. 인쇄 서비스(v0.9) 전에 비용·인쇄 해상도 확인 후 따로 결정
- 운영 DB에 `diary_photo_storage_v0683`을 적용했다. Edge Function·Auth·버킷 설정·Storage 정책 변경 없음.
- **삭제 없음.** 기기(IndexedDB) 일기·사진, 서버 백업의 예전 base64 사진, Storage 파일 모두 지우지 않는다.

## 1. v0.6.82까지의 구조
- 세줄일기: 기기 IndexedDB `travel-diary:{계정}`에 날짜별 1건 `{date, photo(Blob), lines, place, align, font, savedAt}`.
  - 사진 필수, **삭제·휴지통 기능 없음**(날짜별 덮어쓰기만). **날씨·기온 필드 없음**.
- 서버 백업(v0.6.72 `travel_personal_backup`): 날짜별 1행, 사진은 `data:image/jpeg;base64`(한 건 최대 3MB). savedAt이 더 최근인 쪽이 남음. 회원별 잠금 + 행 잠금.
- 사진은 촬영·선택 때 긴 변 1600px, JPEG 0.85로 한 번만 만들어진다(이번에 다시 압축하지 않음).

## 2. 바뀐 것
### 서버 `db-drafts/diary-photo-storage.sql` (운영 적용 완료)
1. 열 `travel_shared.personal_backups.legacy_body jsonb`: 사진을 파일로 옮길 때 **예전 base64 본문을 처음 한 번 그대로 보관**
2. 경로 허용 추가 `personal-photos/{회원}/diary/{YYYY-MM-DD}/{uuid}.jpg` (`photo_path_parts` 교체). 올리기·보기는 기존 정책 그대로 **본인만**(운영자도 볼 수 없음)
3. `public.travel_personal_backup` 교체 — 입출력은 예전 앱과 호환
   - `status`: 날짜별 `photo`('storage'|'base64'), `photo_storage: true` 추가(예전 앱은 무시)
   - `put_diary`: base64(예전 앱) **또는** `photo_path`+`photo_sha256`+`photo_size`
     - 경로는 본인·그 날짜 폴더·uuid 파일명만, **실제로 올린 본인 파일이고 크기가 같아야** 기록(`photo not uploaded`)
     - 같은 일기(저장 시각 같음)의 예전 사진을 옮길 때는 **서버 원본 base64와 SHA-256이 같아야** 기록(`photo mismatch`)
     - 더 오래된 일기는 서버의 최신 일기를 덮어쓰지 않음(기존 규칙 `kept`)
     - 바뀐 사진 파일은 `retired_photo_objects`에 기록만(삭제 없음)
   - 회원별 잠금(`pg_advisory_xact_lock`)·행 잠금·1시간 1200건·일기 3000건 제한 그대로
4. `diary_state`·`diary_generation`과 `diary_lifecycle`로 사진만 삭제, 일기 휴지통 이동·복원·앱 기록 영구 삭제를 동기화한다.
5. `public.travel_photo_storage_report` 교체(운영자만): 연결된 일기 사진 파일을 '연결 안 됨'으로 세지 않음 + `personal_diary {storage, base64, legacy_kept}` **개수만**(회원·경로·사진 없음)

### 앱
- `personal-sync.js`: 서버가 `photo_storage`를 알려 줄 때만 새 방식, 아니면 예전 방식 그대로
  - 올리기: 기기 사진 Blob을 그대로 업로드(새 uuid, 덮어쓰기 없음) → **다시 내려받아 SHA-256·크기 비교** → 같을 때만 경로 기록
  - 올린 경로를 기기 일기에 먼저 적어 둠 → 기록이 실패해 다시 시도해도 **같은 파일을 다시 씀**(파일이 늘지 않음)
  - 서버에 base64로만 있는 예전 일기: 서버 원본 바이트 그대로 파일로 옮김(한 번에 10건, 다음 실행에서 이어서)
  - 받기(다른 기기): 경로로 받아 해시·크기 확인 후 기기에 저장. 받는 동안 이 기기에서 더 최근에 고쳤으면 그대로 둠
  - 1MiB 초과 사진·서버가 형식/권한으로 거부한 사진 → 예전 방식(base64) 백업, 같은 일기는 다시 파일로 시도하지 않음
  - 연결 끊김·서버 오류 → 아무것도 바꾸지 않고 다음 실행(15초 확인·인터넷 재연결·앱 재실행)에서 이어 함
- `photo-store.js`: `uploadBlob`(다시 압축 없이), `download`, `sha256`, `clear`(로그아웃·계정 전환 때 보기 주소 잊기)
- `diary.js`: 사진은 그대로 두고 글만 고치면 이미 올린 파일을 다시 씀(업로드 없음)
- `app.js`: 마이 › 서버 자동 백업 아래에 사진 저장 상태(서버가 지원할 때만 보임)
  - "소중한 사진이 안전하게 저장되었어요" / "여행 사진을 서버에 저장하고 있어요" / "인터넷에 다시 연결되면 저장을 계속합니다" / "일부 사진을 저장하지 못했어요 · 눌러서 다시 시도해 주세요"
  - 숫자: 세줄일기 사진 n장 · 서버 저장 · 대기 · 실패 · 기존 방식 백업, 실패·대기 때 "기존 사진은 이 기기에 안전하게 보존되어 있어요"
  - 누르면 바로 다시 시도(기존 `syncNow`). 세줄일기 화면 안내 문구도 서버 저장으로 바뀜
- `privacy.html`: 사진 저장 문단에 세줄일기 사진(본인만, 운영자도 내용 안 봄) 추가
- 버전 v0.6.83(sw.js VERSION, 모든 HTML `?v=`)

## 3. 변경 파일
- 새 파일: `db-drafts/diary-photo-storage.sql`, `tests/sql/diary-photo-storage.test.cjs`, `tests/personal-photo-checks.cjs`, `WORK-HANDOFF-0.6.83.md`
- 수정: `personal-sync.js`, `photo-store.js`, `diary.js`, `app.js`, `privacy.html`, `sw.js`, HTML `?v=`(index, shared, groups, account, operator, privacy, terms, device-check), `device-check.js`, `trip-subnav.js`, `tests/release-0.6.13.mjs`, `.github/workflows/travel-release-checks.yml`, `PLAN-v0.7.md`, `README.md`, `db-drafts/SERVER-CHANGES.md`, `WORK-HANDOFF-0.6.82.md`(운영 결과 반영)

## 4. 적용 기록

운영 프로젝트 `uuyqhqeautyfveprfjxb`에 `db-drafts/diary-photo-storage.sql`을 적용했다. 개인 일기 사진 이전은 회원 로그인 및 자동 백업 과정에서 계정별로 진행되며 별도의 Edge Function 배포가 필요하지 않다.

## 5. 운영 확인 (테스트 계정)
1. 적용 후 테스트 계정 기기에서 앱 열기 → 마이 › 서버 자동 백업 아래 "소중한 사진이 안전하게 저장되었어요 · 세줄일기 사진 n장 · 서버 저장 n"
2. SQL: `select count(*) filter (where body ? 'photo_path'), count(*) filter (where legacy_body is not null) from travel_shared.personal_backups where kind='diary' and owner = '<테스트 계정>';`
3. 새 일기 저장 → Storage `personal-photos/<테스트 계정>/diary/<날짜>/…jpg` 파일 1개
4. 다른 기기에서 같은 계정 로그인 → 세줄일기 › 지난 일기에서 같은 사진·글
5. 운영자: `select public.travel_photo_storage_report();` → `personal_diary` 숫자 확인(사진·경로는 나오지 않음)
6. 일기 수·글·날짜가 적용 전과 같은지(위 0번 숫자와 비교)

## 6. 자동 검사
- 신규 SQL `tests/sql/diary-photo-storage.test.cjs` 30개(로컬 PostgreSQL 16 + 가짜 storage 스키마 + 실제 personal-backup·photo-storage·diary-photo-storage SQL)
  - 경로 허용/거부(남의 폴더·날짜 모양·uuid·비회원), 본인만 보기(운영자 불가), 해시 불일치 거부, 올리지 않은 경로·크기 다름·남의 파일·다른 날짜·base64+경로 동시 거부
  - 옮긴 뒤 원본 base64 보관, 글·장소·글 모양·저장 시각 그대로, 다시 실행해도 중복 없음, 오래된 기기·예전 앱 덮어쓰기 방지
  - 사진 바꾸면 예전 파일은 지우지 않고 정리 목록에, 예전 앱과 함께 사용, 동시 저장(최근 것만, 오류 없음), 운영자 보고 개수만·일반 회원 거부, Storage 파일은 어떤 경우에도 안 지워짐
- 신규 화면 `tests/personal-photo-checks.cjs` 90개(Chromium, 가짜 Supabase·Storage. 회원 기기 2대 흉내)
  - iPhone SE·iPhone 15 Pro·Pixel 7·iPad Mini·Desktop·Galaxy S9+ × 라이트·다크: 올리기 경로·다시 받아 확인·바이트 동일·글 보존·기기 기록·마이 문구·가로 넘침·콘솔 오류
  - 예전 base64 옮기기, 다시 실행 중복 없음, 두 번째 기기 복원(바이트 동일, 사진 표시), 글만 고치면 업로드 없음, 오래된 기기가 덮어쓰지 않음
  - 업로드 실패 → 기기·서버 그대로 + 안내 → 다시 시도 저장, 업로드 성공 후 기록 실패 → 같은 파일 재사용, 받은 파일 해시 불일치 → 기록 안 함, 오프라인 → 다시 연결되면 저장, 1MiB 초과 → base64 백업(재시도 반복 없음), SQL 적용 전 → 예전 방식·사진 줄 숨김, 다른 계정은 내 사진 파일을 받을 수 없음
- 기존 유지(로컬): release 통과, password-edge 29, recovery-edge 39, SQL photo-storage 49·diary-photo 21(새 SQL 적용 후), browser-checks 215/215, password-checks 247/247, diary-photo-checks 92/92, device-check-checks 82/82, photo-storage-checks 76/76, recovery-e2e 77/77
- GitHub Actions: [PR 검사](https://github.com/logincj74-bit/travel-app/actions/runs/48512069180), [배포 후 검사](https://github.com/logincj74-bit/travel-app/actions/runs/48515018579) 모두 4/4 통과.

## 7. 운영 적용과 검증

- 2026-12-10 KST에 `diary_photo_storage_v0683` 적용. 적용 당시 개인 일기 1건과 개인 여행 백업 4건의 본문 해시가 적용 전후 일치했다.
- PR #68 병합 커밋 `df55e411dd3e5b2aea01bb9aa5c196baca9be6cd`. Pages 배포 성공, 배포 후 자동 검사 4/4 통과.
- 운영자 실기기 10/10 통과. 기존 일기 표시, 사진과 새 일기 저장, 사진만 삭제, 휴지통, 복원, 앱 기록 영구 삭제, 아이폰·아이패드 사진 및 삭제·복원 상태 동기화, 사진 서버 저장 상태를 확인했다.
- 초기 개발 이후 `diary_state`·`diary_generation`과 `diary_lifecycle`이 추가됐다. 과거 백업 함수로 복구할 때 삭제 표시와 Storage 경로의 호환성을 먼저 검증해야 한다.
- 앱에서 일기 기록을 영구 삭제하면 본문과 사진 연결, 해당 원본 보관 데이터를 제거하고 삭제 표시를 남긴다. 저장소 파일과 별도 백업 사본의 물리적 정리는 승인 후 진행한다.

## 8. 공동 여행 UI 개선판(PR #69)

- 병합 커밋 `beca7603489721741927c7f9ae76231102a8aaca`. 앱 버전 v0.6.83, 공동 여행 UI 리소스 0.6.83-ui1.
- 공동 기능 6개에 컬러 아이콘을 적용하고 초대, 참여 관리, 날짜 및 마무리를 ‘여행 관리’로 이동했다.
- [Pages 배포 성공](https://github.com/logincj74-bit/travel-app/actions/runs/48525551245). [배포 후 자동 검사 4/4 통과](https://github.com/logincj74-bit/travel-app/actions/runs/48525551337). 공개 페이지에서 새 리소스 버전을 확인했다.
- 운영자 실기기 확인은 대기 중이다. 설치형 PWA 업데이트, 권한별 화면, 초대, 뒤로가기·스와이프가 확인 대상이다.
