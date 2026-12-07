# v0.6.34 — survival kit map launch
- Existing mobile detection and naverAppURL reused for 길찾기 card. Mobile tap directly requests nmap://map, desktop opens web map. Best-effort web fallback after 1.8s if page remains visible; canceled on hidden/pagehide. OS confirmation may appear, installed-app detection not guaranteed. Existing route search links unchanged.
- Tests render mobile and desktop card, check fallback wiring. Native device launch not verified. No design/database/permission changes.
