# icheong.com 대표 소개 페이지

이청(以聽) 대표 주소 `icheong.com`(및 `www.icheong.com`)에 올릴 정적 페이지. 이청 Trip 앱(travel-app)과는 **별도 저장소·별도 사이트**로 운영한다.
외부 글꼴·스크립트·분석 도구 없음. 라이트·다크 자동.

## 파일
index.html, 404.html, CNAME(`icheong.com`), brand.svg, icon-192.png, hero.jpg(1440), hero-720.jpg(모바일), og.jpg(공유 미리보기 1200×630, 사진 autumn-05)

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
`data-trip-link`가 붙은 링크 4곳(github.io/travel-app/…)을 `https://trip.icheong.com/…`으로 바꾼다. 바꾸지 않아도 GitHub 자동 이동으로 열린다.
