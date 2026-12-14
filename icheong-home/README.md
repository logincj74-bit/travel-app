# icheong.com 대표 소개 페이지

이청(以聽) 대표 주소 `icheong.com`(및 `www.icheong.com`)에 올릴 정적 페이지. 이청 Trip 앱(travel-app)과는 **별도 저장소·별도 사이트**로 운영한다.
외부 글꼴·스크립트·분석 도구 없음. 라이트·다크 자동.

## 파일
index.html, 404.html, CNAME(`icheong.com`), brand.svg, icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png(180), manifest.webmanifest, hero.jpg(1440), hero-720.jpg(모바일), og.jpg(공유 미리보기 1200×630, 사진 autumn-05)

### 아이콘 (A1 · 딥 포레스트 · 샴페인 골드)
- 聽(들을 청)을 크게, 오른쪽 아래 붉은 心(마음 심) 인장: 以聽得心
- 글자는 Noto Serif TC Bold(SIL Open Font License)를 윤곽선(path)으로 바꿔 넣어 글꼴 없이도 같은 모양
- brand.svg: 둥근 모서리(브라우저 탭·페이지 머리 로고) / apple-touch-icon.png·icon-*.png: 꽉 찬 사각(기기가 모서리를 깎음)
- icon-maskable-512.png: Android 모양 마스크용(내용 80% 축소)
- 홈 화면 이름: "이청"(apple-mobile-web-app-title, manifest short_name)
- 바꾼 뒤 홈 화면의 기존 아이콘은 지우고 다시 추가해야 새 아이콘으로 바뀜

## 배포 (ChatGPT)
1. 새 공개 저장소 `logincj74-bit/icheong-home` 생성, 이 폴더의 파일을 저장소 **루트**에 복사
2. Settings › Pages › Deploy from a branch › main / (root)
3. Custom domain `icheong.com` (CNAME 파일과 같음) → DNS 확인 후 Enforce HTTPS
4. 운영자 DNS (구입처):
   - `@` A 185.199.108.153 / 185.199.109.153 / 185.199.110.153 / 185.199.111.153
   - (선택) `@` AAAA 2606:50c0:8000::153 / 2606:50c0:8001::153 / 2606:50c0:8002::153 / 2606:50c0:8003::153
   - `www` CNAME logincj74-bit.github.io  (GitHub이 www → icheong.com으로 자동 이동)
   - `trip` CNAME 은 이청 Trip 전환 때 추가(WORK-HANDOFF-0.6.74.md)
5. 계정 Settings › Pages › Verified domains에 icheong.com 추가(TXT)

## 이청 Trip 주소 전환 후
`data-trip-link`가 붙은 링크 4곳은 `https://trip.icheong.com/…`으로 바꿔 두었다(PR trip-domain-cutover). **이청 Trip 새 주소가 열리는 것을 확인한 뒤에** icheong-home 저장소에 복사한다. 먼저 복사하면 버튼이 열리지 않는다.
