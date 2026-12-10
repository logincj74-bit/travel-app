# WORK-HANDOFF 0.6.81 — 이 기기 점검 화면 (v0.7 작업 A)

- 기준: main 65ec0c8 (v0.6.80) + `PLAN-v0.7.md`(v0.7 명세서, Gmail SMTP 결정 반영) / 브랜치 `premium-v0.6.81` / PR #65 https://github.com/logincj74-bit/travel-app/pull/65
- **운영 서버 변경 없음.** SQL·Edge Function·Auth 변경 없음.

## 1. 왜
실기기 검증을 이청님이 문서를 보며 하기 어렵다는 의견에 따라, **휴대폰에서 화면 하나만 열면 대부분이 자동으로 점검되고 나머지는 버튼 한 번으로 확인**하게 했다.

## 2. 변경
- 새 화면 `device-check.html` + `device-check.js` (마이 › 설정 › "📋 이 기기 점검", 모든 회원)
  - 자동 점검: 기기·OS·브라우저, 화면 크기·테마, 홈 화면 앱으로 실행 여부(아이폰은 안내), 인터넷, 앱 저장(서비스 워커), 기기 알림 지원·권한·등록 여부(푸시 주소는 서비스 이름만), 기기 저장소(localStorage·IndexedDB 쓰기/읽기), 저장 공간, **날짜·시간 입력 칸이 카드 안에 들어가는지(함께 여행과 같은 CSS로 그 기기에서 실제 측정)**, 화면 가로 넘침, 공유·복사 지원, 로그인 여부(누구인지는 표시 안 함)
  - 직접 확인 12개: 사진 촬영·보관함(사진을 읽으면 자동 "됐어요", 저장 안 함), 알림 보이기(서비스 워커가 기기 알림 표시), 문자 앱 열기(받는 사람 없이 문구만), 공유, 복사, 날짜 고르기, 스와이프·뒤로가기, 인터넷 없이 열기, 모임 알림, 운영자 복구 요청 알림, 이메일 재설정 — 각각 "됐어요 / 안 돼요 / 건너뛰기"
  - 결과·메모는 **그 기기 localStorage에만**(서버 전송 없음). "결과 복사"·"결과 공유"로 전달. 결과에 이름·전화번호·이메일·회원 번호 없음
- `app.js` 마이 메뉴 링크, `travel-history.js` 앱 안 이동 목록, `sw.js` 캐시, `account.css` 스타일(라이트·다크), 버전 0.6.81
- `PLAN-v0.7.md`: v0.7 명세서(작업 A~F), 이메일은 Gmail SMTP로 결정
- 검사: 새 `tests/device-check-checks.cjs`, release 정적 검사, CI browser 작업에 추가

## 3. 자동 검사 (로컬)
| 검사 | 결과 |
|---|---|
| device-check-checks(신규) | 82/82 — iPhone SE·iPhone 15 Pro·Pixel 7·Galaxy S9+·iPad Mini·Desktop × 라이트·다크(서울 시각 기준), 서비스 워커·저장소·날짜 입력 측정 통과, 직접 확인(사진 고르기·촬영 입력·기기 알림 실제 표시·복사·결과 보존·결과 문구·개인정보 없음·처음부터) |
| 기존 검사 | release 통과, password-edge 29, recovery-edge 39, SQL 45·47·11·21, recovery-e2e 77/77, password-checks 247/247, browser-checks 215/215, diary-photo-checks 92/92 |

## 4. 운영 서버 변경: 없음

## 5. 이청님이 하실 일 (휴대폰만 있으면 됨)
1. 배포 후 아이폰에서 Safari로 이청 Trip을 열고 → 공유 버튼 → **홈 화면에 추가** → 홈 화면의 이청 Trip 아이콘으로 열기
2. 마이 › 설정 › **📋 이 기기 점검**
3. 위에서부터 버튼을 눌러 보고 "됐어요/안 돼요"만 고르기 (해당 없으면 건너뛰기)
4. 맨 아래 **결과 복사** → Claude 대화창에 붙여 넣기
5. 안드로이드 휴대폰이 있으면 같은 방법으로 한 번 더

## 6. Gmail 메일 설정 (이메일 비밀번호 재설정용) — 이청님 1가지 + ChatGPT 1가지
- **이청님**: 보낼 Gmail에서 앱 비밀번호 16자리 만들기
  1. 휴대폰이나 PC에서 myaccount.google.com 접속 → 보안
  2. "2단계 인증"이 꺼져 있으면 켜기(문자 인증)
  3. 검색창에 "앱 비밀번호" 검색 → 앱 이름에 `이청 Trip` 입력 → 만들기 → 16자리가 나옴
  4. 이 16자리는 **채팅에 붙여 넣지 말고**, Supabase 설정 화면(아래)에만 입력. 화면을 닫으면 다시 볼 수 없으니 바로 입력
- **ChatGPT(또는 Supabase 화면을 함께 보며 이청님)**: Supabase › Authentication › Emails › SMTP Settings → Enable custom SMTP
  - Sender email: 그 Gmail 주소 / Sender name: `이청 Trip`
  - Host: `smtp.gmail.com` / Port: `465` / Username: 그 Gmail 주소 / Password: 앱 비밀번호 16자리
  - 저장 후 Redirect URLs·Reset Password 템플릿은 WORK-HANDOFF-0.6.77.md 3절 그대로
- 확인: 점검 화면의 "이메일 비밀번호 재설정" 항목

## 7. 미검증
- 이 화면 자체를 실제 아이폰·안드로이드에서 열어 본 적 없음(에뮬레이션만). 특히 아이폰 Safari의 날짜 칸 측정값, 문자 앱 열기, 공유 화면
- Gmail SMTP 실제 발송(설정 전)

## 8. 롤백
병합 커밋 revert(서버·데이터 영향 없음). 기기에 남은 점검 결과는 `travel-device-check-v1` 한 항목뿐이며 앱 동작에 영향 없음.
