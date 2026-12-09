# Velo 웹 비주얼 갭 매트릭스

이 문서는 Velo for Android(다크 크롬)를 기준으로 현재 웹 구현의 요소별 차이를 수치로 기록한다.
표는 하네스(`scripts/visual/element-census.mjs`)가 생성하고, 산문은 사람이 고친다. UI PR은 자기가
건드린 요소의 행을 이 문서에 갱신하고 PNG를 첨부하지 않으면 병합하지 않는다(AGENTS.md Design
fidelity).

## 기준 SSoT

- 색: `velo-android/app/src/main/java/io/github/yhzion/velo/ui/theme/Tokens.kt`의
  `VeloPalettes.dark` — `chrome`, `sidebar`, `overlay`, `backdrop`, `raised`, `textOnRaised`,
  `paneFocus`.
- 치수·타입: 같은 디렉터리의 `Metrics.kt` — `veloSizes()`, `veloRadii()`, `VeloType`, 기본
  `UiSize.Medium`. 보드 값은 Medium 기준이고 `medium()` 변환이 Medium에서 상쇄되므로 보드의 dp가
  그대로 기본 크기가 된다(사이드바 320, 행 56/60, pill 24, pane 16, overlay 32, caption 13).
- 캡처 대조: 안드로이드 실기 캡처 파이프라인은 #59가, 요소 id SSoT는 #70이 아직 진행 중이다.
  그전까지 기준은 토큰·치수 실측값이며, 요소 캡처는 웹 fixture에서만 뜬다.
- 지표: 색 차이는 **CIE76 ΔE(Lab)**. 2026-12 시드(chrome.surface 0.8, accent 39.2, overlay
  12.1 …)가 CIE76로 계산돼 있어 지표를 하나로 고정했다. 반투명 색은 행의 `base`(기본 검정) 위에
  합성한 뒤 비교한다. 길이는 CSS px = dp(device-pixel-ratio 1)로 그대로 비교한다.
- 창 크기: 웹 데스크톱 기준 1440×900 고정 뷰포트. Android 쪽은 Medium UI 크기의 레이아웃
  치수를 쓴다.

## 판정 어휘와 임계값

| verdict | 규칙 | 의미 |
|---|---|---|
| `match` | ΔE ≤ 2, 길이/폰트 차 ≤ 1 px | 눈에 띄지 않는 차이 |
| `acceptable` | ΔE ≤ 4, 길이/폰트 차 ≤ 2 px, 또는 `ACCEPTED` 사유가 있는 행 | 검토에서 명시적으로 수용한 차이(사유 필수) |
| `mismatch` | ΔE > 4 또는 길이/폰트 차 > 2 px | 고치거나 사유를 남겨야 함 (후속 이슈 소유) |
| `unimplemented` | 선택자가 측정 표면에 없음 | 웹에 아직 없는 요소 |

AGENTS.md의 "ΔE > 2 또는 지오메트리/폰트 차 1 px 초과는 고치거나 매트릭스에 사유와 함께 명시적
수용"을 그대로 옮겼다. 한 행의 판정은 검사 항목 중 **가장 나쁜 값**이다. `acceptable`은 두 가지
경우뿐이다: ΔE 2–4 / 1–2 px 밴드, 또는 하네스 `ACCEPTED`에 사유를 적어 둔 행(웹 고유 크롬 행의
의도적 차이 등). 사유 없는 `mismatch`는 그 행의 `followUp` 이슈가 소유한다.

## 측정 방법 (1커맨드)

```sh
node scripts/visual/element-census.mjs                 # fixture + headless Chrome, 서버 불필요
node scripts/visual/element-census.mjs --json /tmp/gap.json --shots /tmp/gap-shots
node scripts/visual/element-census.mjs --tokens-only   # 색 토큰만, Chrome·서버 불필요
node scripts/visual/element-census.mjs --url http://127.0.0.1:41731/   # 열린 dev 표면 실측
node scripts/visual/element-census.mjs --check         # 표/어휘 완전성 검사, 실패 시 exit 1
```

기본 실행은 `index.html`과 `src/style.css`로 fixture를 만든다. fixture는 `index.html`의 셸을
그대로 쓰고, 앱이 런타임에 만드는 동적 노드(세션 행·탭·패널 슬롯·패널 제목·오류 배지·스크롤
배지·복사 힌트·패널 메뉴)를 같은 클래스와 대표 표시 상태로 넣는다. 그래서 Rex 서버 없이도 모든
셸 요소를 측정할 수 있다. 고정 뷰포트에서 DOM rect별 PNG를 캡처하고 computed style을 읽는다.

- `--url`은 실제 dev 표면을 잰다. 세션이 연결돼야 생기는 요소는 그 모드에서 `unimplemented`가
  된다(실제 상태를 반영한 정직한 판정).
- `--tokens-only`는 `src/style.css`의 `--*` 값만 읽어 색 토큰 표를 갱신한다. 요소 표는 마지막
  전체 실행 값을 유지한다.
- JSON은 stdout으로 나가고(`--json`으로 파일 저장), 표는 이 문서의 `<!-- census:*:start/end -->`
  마커 사이만 다시 쓴다.
- 기본 스크린샷 경로는 임시 디렉터리이며 실행 기록 블록에 적힌다. PR에는 `--shots`로 고른
  디렉터리의 PNG를 첨부한다.

## 현재 시드 결과 (요약)

셸 기하(#55·#87): 사이드바 320(Medium), 글래스 컨트롤(주소·연결·새 세션·툴바 버튼) 48, 세션
행 56/캡슐(12 시작·6 끝·12 간격), 세션 머리글 36+, 탭 스트립 30/글래스 타일 8, 툴바 72
(12/12/10/6)로 정렬됐다. `sidebar.*`, `tabs.*`, `toolbar.*`는 모두 `match`다.

남은 판정: `shell.body`는 문서 배경색이 `--v-backdrop`(검정)이라 chrome.surface와 ΔE 5.67
(#54). 색 토큰 표는 `--bg`/`--surface`/`--border` 등이 hex가 아닌 `var()` 별칭이고 입력 배경이
리터럴이라 `unimplemented`/`mismatch`이며 #54가 소유한다. 패널 쪽 기하는 #57이 소유한다:
패널 슬롯 8(현재 4), paneFocus 2(현재 1), 메뉴 radius 32·min-width 170(현재 24·200), 배지
11(스크롤백은 24), 메뉴 항목 radius 24(현재 0).

## 요소별 실측 (fixture, 1440×900)

<!-- census:elements:start -->
| element | id | measured | verdict | Δ (web / reference) | follow-up |
|---|---|---|---|---|---|
| 문서 배경 | `shell.body` | 1440×900 @ 0,0 | `mismatch` | chrome.surface ΔE 5.67 (web #000000 / ref #0F1015); font-size 0.0px (13 / 13) | #54 |
| 사이드바 | `sidebar` | 320×900 @ 0,0 | `match` | sidebar.surface ΔE 1.45 (web #101014 a0.00→#101014 / ref #0B0C11); width 0.0px (320 / 320); sidebar.divider ΔE 0.00 (web #2b2c30 / ref #2B2C30) | #55 |
| 주소 입력 | `sidebar.address` | 224×48 @ 12,12 | `match` | chrome.text ΔE 0.00 (web #f5f8fe / ref #F5F8FE); chrome.glass ΔE 0.00 (web #25282f / ref #25282F); chrome.glassEdge ΔE 0.00 (web #424348 / ref #424348); radius 0.0px (24 / 24); height 0.0px (48 / 48); font-size 0.0px (16 / 16) | #55 |
| 연결 버튼 | `sidebar.connect` | 63×48 @ 244,12 | `match` | chrome.glass ΔE 0.00 (web #25282f / ref #25282F); chrome.glassEdge ΔE 0.00 (web #424348 / ref #424348); radius 0.0px (24 / 24); height 0.0px (48 / 48); font-size 0.0px (16 / 16) | #55 |
| 연결 상태 줄 | `sidebar.connection` | 295×15 @ 12,68 | `match` | sidebar.secondary ΔE 0.00 (web #8c8f94 / ref #8C8F94); font-size 0.0px (13 / 13) | #55 |
| 세션 머리글 | `sidebar.sessions-head` | 295×48 @ 12,95 | `match` | sidebar.secondary ΔE 0.00 (web #8c8f94 / ref #8C8F94); font-size 0.0px (15 / 15) | #55 |
| 새 세션 버튼 | `sidebar.new-session` | 31×48 @ 276,95 | `match` | sidebar.glass ΔE 0.00 (web #24262b / ref #24262B); radius 0.0px (24 / 24); height 0.0px (48 / 48) | #55 |
| 세션 목록 | `sidebar.sessions` | 295×720 @ 12,151 | `match` | gap 0.0px (0 / 0) | #55 |
| 세션 행 | `sidebar.session-row` | 295×56 @ 12,151 | `match` | sidebar.text ΔE 0.00 (web #f3f4f9 / ref #F3F4F9); height 0.0px (56 / 56); Capsule (h/2) r28.0/h2 28.0; font-size 0.0px (16 / 16) | #55 |
| 선택된 세션 행 | `sidebar.session-row.selected` | 295×56 @ 12,263 | `match` | sidebar.selected ΔE 0.00 (web #191a1f / ref #191A1F); sidebar.text ΔE 0.00 (web #f3f4f9 / ref #F3F4F9) | #55 |
| 사이드바 하단 | `sidebar.foot` | 295×9 @ 12,879 | `match` | sidebar.secondary ΔE 0.00 (web #8c8f94 / ref #8C8F94); sidebar.divider ΔE 0.00 (web #2b2c30 / ref #2B2C30); font-size 0.0px (13 / 13) | #55 |
| 탭 스트립 | `tabs` | 1120×30 @ 320,0 | `match` | min-height 0.0px (30 / 30) | #55 |
| 탭(비활성) | `tabs.tab` | 55×30 @ 328,0 | `match` | chrome.glass ΔE 0.00 (web #25282f / ref #25282F); height 0.0px (30 / 30); radius 0.0px (8 / 8); font-size 0.0px (16 / 16) | #55 |
| 탭(활성) | `tabs.tab.active` | 55×30 @ 387,0 | `match` | chrome.glassSelected ΔE 0.00 (web #3a3d44 / ref #3A3D44); chrome.onGlass ΔE 0.00 (web #f5f8fe / ref #F5F8FE) | #55 |
| 툴바 | `toolbar` | 1120×72 @ 320,30 | `match` | chrome.divider ΔE 0.00 (web #2b2c30 / ref #2B2C30); gap 0.0px (8 / 8) | #55 |
| 툴바 버튼 | `toolbar.button` | 69×48 @ 332,44 | `match` | chrome.glass ΔE 0.00 (web #25282f / ref #25282F); chrome.glassEdge ΔE 0.00 (web #424348 / ref #424348); radius 0.0px (24 / 24); height 0.0px (48 / 48); font-size 0.0px (16 / 16) | #55 |
| 패널 영역 | `panes` | 1120×798 @ 320,102 | `match` | backdrop.surface ΔE 0.00 (web #000000 / ref #000000) | #57 |
| 패널 슬롯 여백 | `pane.slot` | 560×798 @ 320,102 | `mismatch` | padding -4.0px (4 / 8) | #57 |
| 패널 카드 | `pane` | 552×790 @ 324,106 | `mismatch` | chrome.surface ΔE 5.67 (web #000000 / ref #0F1015); chrome.divider ΔE 6.75 (web #1d1e23 / ref #2B2C30); border-width 0.0px (1 / 1); radius 0.0px (16 / 16) | #57 |
| 포커스 패널 | `pane.focused` | 552×790 @ 884,106 | `match` | paneFocus over pane fill ΔE 0.80 (web #5974ac a0.70→#000000 / ref #5975ac); border-width -1.0px (1 / 2) | #57 |
| 패널 제목 줄 | `pane.title` | 550×25 @ 325,107 | `acceptable` | backdrop.surface ΔE 5.67 (web #0f1015 / ref #000000); textOnRaised ΔE 19.59 (web #8c8f94 / ref #C2C3C9); height -15.0px (25 / 40); font-size -1.0px (12 / 13) — accepted: 웹 제목 줄은 21px 단일 행이고 배경을 띄운다(Android 캡션 40dp는 타일·미니맵 포함, 지면은 검정); 재설계는 #57 | #57 |
| 패널 오류 배지 | `pane.status` | 125×24 @ 333,863 | `mismatch` | danger ΔE 45.75 (web #ff9994 / ref #FF453A); danger ΔE 91.97 (web #444854 / ref #FF453A); radius 0.0px (11 / 11); font-size -1.0px (12 / 13) | #57 |
| 스크롤백 배지 | `pane.scroll` | 70×24 @ 797,863 | `mismatch` | chrome.accent ΔE 53.66 (web #fcfeff / ref #7FA6F5); overlay.glass ΔE 0.00 (web #393d49 / ref #393D49); radius +13.0px (24 / 11); font-size -1.0px (12 / 13) | #57 |
| 복사 모드 힌트 | `pane.copy-hint` | 322×35 @ 439,852 | `mismatch` | overlay.text ΔE 0.00 (web #fcfeff / ref #FCFEFF); overlay.glass ΔE 4.97 (web #2e323e / ref #393D49); overlay.accent ΔE 52.41 (web #444854 / ref #7FA6F5); radius 0.0px (24 / 24); font-size 0.0px (13 / 13) | #57 |
| 패널 컨텍스트 메뉴 | `pane.menu` | 200×114 @ 325,107 | `mismatch` | overlay.surface ΔE 0.00 (web #2e323e / ref #2E323E); overlay.divider ΔE 0.00 (web #444854 / ref #444854); radius -8.0px (24 / 32); gap -6.8px (0 / 6.8); min-width +30.0px (200 / 170) | #57 |
| 메뉴 항목 | `pane.menu-item` | 198×48 @ 326,116 | `mismatch` | overlay.text ΔE 0.00 (web #fcfeff / ref #FCFEFF); height 0.0px (48 / 48); radius -24.0px (0 / 24); font-size 0.0px (16 / 16) | #57 |
| 빈 상태 안내 | `empty` | 0×0 @ 0,0 | `match` | chrome.secondary ΔE 0.00 (web #8c8f94 / ref #8C8F94); font-size 0.0px (13 / 13) | #57 |
<!-- census:elements:end -->

### chrome 모듈 fixture 실측 (#88)

`src/app/chrome.ts`는 앱 셸에 아직 마운트되지 않아 위 census 표(index.html + style.css)에는 잡히지
않는다. 이 leaf의 시각 변경은 모듈 단독 fixture(`renderChromeFixture()`, 1440×900, 320 px 사이드바)를
헤드리스 Chrome으로 실측한 아래 표로 판정한다. 증거 PNG: `docs/visual/report/88/`(`before-fixture`,
`after-fixture`, `after-sidebar`, `after-workspace-chrome`, `after-control-focus`, `after-row-pressed`).

| element | selector | measured (web) | reference (Medium) | verdict | remaining |
|---|---|---|---|---|---|
| 사이드바 툴바 | `.chrome-sidebar-toolbar` | 302×74, padding 12/12/10/6 | toolbar min 72, padding 12/12/10/6 (`Sidebar.kt:540`) | `match` | 74 = 52 캡슐 + 22 패딩, 최소 72 충족 |
| 툴바 글래스 컨트롤 | `.chrome-sidebar-toolbar > .chrome-icon-btn` | 48×48, 캡슐, 아이콘 24, glass/glassEdge | control 48, icon 23.8 | `match` | 23.8→24 반올림 |
| 글래스 캡슐 | `.chrome-tool-group` | 150×52, 셀 48, inset 3(패딩 2 + 보더 1) | capsule 52, control 48, cellInset 3 | `match` | — |
| 업데이트 점 | `.chrome-has-badge::after` | 9 px + 2 px glass 링 | dot 9 (ringed in surface) | `match` | — |
| This Device | `.chrome-device` | 302×53, 아이콘 20, 점 8 | 53, icon 20, mark 8 (`Sidebar.kt:1282-1298`) | `match` | — |
| 원격 행 | `.chrome-remote-row` | 258×56, 아이콘 22, gap 12 | 56, icon 22, gap 12 (`Sidebar.kt:1339-1394`) | `match` | 폭은 사이드바 인셋에 따름 |
| 세션 머리글 | `.chrome-session-row` | 200×44, 셰브론 17, 버튼 40×44/아이콘 17 | 44, iconSmall 17, 40×44 (`Sidebar.kt:1047-1089`) | `match` | — |
| 탭 행 | `.chrome-tab-row` | 232×56, 타일 30 r8, 글리프 18 | tabRow 56, tabTile 30, tile 8, 0.6×30=18 | `match` | — |
| 작업 점 | `.chrome-dots` | 23×5, 점 5 gap 4, 660 ms·지연 0/220/440, opacity .45–1 | `WorkingDots(5,4)`, 3×220 ms, alpha .45+.55 | `match` | 파형 10 샘플에서 최소 .45·최대 ≈1 확인 |
| 대기 점 | `.chrome-waiting` | 9 px warning + 2 px surface 링 | dot 9, warning, ringed | `match` | — |
| 음소거·오프라인 | `.chrome-muted svg`, `.chrome-offline svg` | 14×14 secondary | statusIcon 13.6 | `match` | 13.6→14 반올림 |
| 탭 스트립 | `.chrome-tabstrip`, `.chrome-tab-select` | 40 컨테이너, 탭 30 | tabTile 30 (탭 캡슐) | `acceptable` | 웹 전용 윈도 스트립(Android에 대응 행 없음); 컨테이너 40은 X 히트 영역용 |
| 스트립 닫기 | `.chrome-tab .chrome-tab-close` | 24×24, 아이콘 14 | Android 40×44 in 56 행 | `acceptable` | 30 px 스트립 안에 들어가도록 축소; 세션 탭 행의 X는 40×44 |
| 워크스페이스 툴바 | `.chrome-workspace-toolbar` | 1082×72, divider | toolbar 72 | `match` | — |
| 툴바 버튼 | `.chrome-tool` | 48×48, 아이콘 24, glass+glassEdge | control 48, icon 23.8, glass/glassEdge | `match` | hover glassSelected, press glass+accent rim, focus 2 px accent는 웹 파생(baseline gaps §3) |
| 비활성 버튼 | `.chrome-tool:disabled` | 48×48, glass+glassEdge, 글리프 #5F6064 | disabled는 glass 유지 + disabled 글리프 | `match` | — |
| 행 상태 | `.chrome-row`, `.chrome-device`, `.chrome-tab-select` | hover selected / press glass+glassEdge / focus 2 px accent | Android에 hover/press/focus 없음 | `acceptable` | baseline gaps §3 규칙대로 같은 surface group 안에서만 파생 |

census는 이 leaf 적용 전후 모두 `40 rows (match 18, acceptable 2, mismatch 9, unimplemented 11)`이다.
chrome.ts가 index.html fixture에 마운트되지 않아 census 수치는 변하지 않으며, 이 leaf의 전후 증거는
위 모듈 fixture 행과 PNG다. (13개 토큰 행이 `unimplemented`인 것은 `:root` 별칭 `--bg` 등이 하네스의
색 추출 regex와 맞지 않는 기존 하네스 한계로, #71 표면 범위다.)

### PWA 업데이트 배너 실측 (#105)

`src/main.ts`가 프로덕션 빌드에서 `registerPwa()`를 호출하고, 대기 중인 서비스 워커가 있을 때
`src/pwa.ts`의 `mountUpdateBanner()`가 하단 중앙에 띄운다. `docs/parity.md` §36(APK 업데이트 →
PWA 서비스 워커 업데이트)의 웹 구현이라 Android에 픽셀 대응 행이 없다. 기준은 토큰·치수이며,
`.velo-update-banner`는 대기 워커 `v2`를 붙인 dev 표면에서 1440×900으로 실측했다. 증거 PNG:
`docs/visual/report/105/update-banner.png`.

| element | selector | measured (web) | reference (Medium) | verdict | remaining |
|---|---|---|---|---|---|
| 업데이트 배너 표면 | `.velo-update-banner` | 404×50 @ 518,838 (하단 중앙, 12 px + safe-area), radius 8, padding 8/10/8/12, max-width `min(92vw,560)` | radii.tile 8, chrome.glass #25282F 채움, chrome.divider #2B2C30 테두리 | `match` | 폭은 내용에 맞춤, z는 최상위 status |
| 배너 제목 | `.velo-update-banner strong` | 13 px / 600, chrome.text #F5F8FE | type.caption 13, chrome.text | `match` | — |
| 배너 설명 | `.velo-update-banner span` | 12 px, chrome.secondary #8C8F94 | type.caption 13, chrome.secondary | `acceptable` | 오버레이 밀도로 13→12 한 단계 축소(Android 대응 행 없음) |
| 배너 액션 | `.velo-update-banner button` | 업데이트 74×25, 나중에 62×25, pill 24, glass+glassEdge, 13 px | radii.pill 24, chrome.glass/glassEdge | `acceptable` | 높이 25 vs control 48 — 배너 안 조밀 버튼, 웹 전용 |


## 토큰 차이 (현재 웹 `src/style.css` vs Velo dark)

<!-- census:tokens:start -->
| token | web | reference | ΔE | verdict | follow-up |
|---|---|---|---|---|---|
| `token.chrome.surface` | — | chrome.surface #0F1015 | 5.67 | `unimplemented` | #54 |
| `token.chrome.selected` | — | chrome.selected #1D1E23 | 11.93 | `unimplemented` | #54 |
| `token.chrome.divider` | — | chrome.divider #2B2C30 | 18.26 | `unimplemented` | #54 |
| `token.chrome.text` | — | chrome.text #F5F8FE | 97.57 | `unimplemented` | #54 |
| `token.chrome.secondary` | — | chrome.secondary #8C8F94 | 59.38 | `unimplemented` | #54 |
| `token.chrome.accent` | — | chrome.accent #7FA6F5 | 81.38 | `unimplemented` | #54 |
| `token.sidebar.surface` | #131318 (literal) — #sidebar의 리터럴(토큰 아님) | sidebar.surface #0B0C11 | 2.84 | `acceptable` | #54 |
| `token.overlay.surface` | — — 웹은 오버레이에 chrome --surface 재사용 | overlay.surface #2E323E | 22.44 | `unimplemented` | #54 |
| `token.chrome.glass` | — | chrome.glass #25282F | 16.86 | `unimplemented` | #54 |
| `token.chrome.glassEdge` | — | chrome.glassEdge #424348 | 28.67 | `unimplemented` | #54 |
| `token.overlay.divider` | — | overlay.divider #444854 | 31.62 | `unimplemented` | #54 |
| `token.danger` | — | danger #FF453A | 102.16 | `unimplemented` | #54 |
| `token.field.surface` | #0c0c10 (literal) — input/textarea 배경 리터럴 | chrome.glass #25282F | 13.05 | `mismatch` | #54 |
<!-- census:tokens:end -->

## 인벤토리 (최소본, #70 대기)

#70(`docs/design/elements.md`)이 병합되면 id를 그 문서에 맞춘다. 현재 인벤토리는 `index.html`,
`src/style.css`, `src/term/view.ts`가 만드는 셸 요소만 담는다. id·선택자·기준·후속 이슈는
하네스의 `INVENTORY`가 단일 소스다.

<!-- census:inventory:start -->
| element | id | area | selector | reference | follow-up |
|---|---|---|---|---|---|
| 전역 배경 | `token.chrome.surface` | token | `var(--bg)` | chrome.surface #0F1015 | #54 |
| 선택 필(pill) | `token.chrome.selected` | token | `var(--surface)` | chrome.selected #1D1E23 | #54 |
| 구분선(hairline) | `token.chrome.divider` | token | `var(--border)` | chrome.divider #2B2C30 | #54 |
| 기본 텍스트 | `token.chrome.text` | token | `var(--fg)` | chrome.text #F5F8FE | #54 |
| 보조 텍스트 | `token.chrome.secondary` | token | `var(--muted)` | chrome.secondary #8C8F94 | #54 |
| 액센트 | `token.chrome.accent` | token | `var(--accent)` | chrome.accent #7FA6F5 | #54 |
| 사이드바 배경 | `token.sidebar.surface` | token | `#131318` | sidebar.surface #0B0C11 | #54 |
| 오버레이 표면 | `token.overlay.surface` | token | `var(--surface)` | overlay.surface #2E323E | #54 |
| 글래스 컨트롤 채움 | `token.chrome.glass` | token | `var(--surface)` | chrome.glass #25282F | #54 |
| 글래스 테두리 | `token.chrome.glassEdge` | token | `var(--border)` | chrome.glassEdge #424348 | #54 |
| 오버레이 구분선 | `token.overlay.divider` | token | `var(--border)` | overlay.divider #444854 | #54 |
| 위험/오류 | `token.danger` | token | `var(--danger)` | danger #FF453A | #54 |
| 입력 필드 채움 | `token.field.surface` | token | `#0c0c10` | chrome.glass #25282F | #54 |
| 문서 배경 | `shell.body` | shell | `body` | chrome.surface #0F1015, type.caption 13px | #54 |
| 사이드바 | `sidebar` | sidebar | `#sidebar` | sidebar.surface #0B0C11, sizes.sidebar 320px, sidebar.divider #2B2C30 | #55 |
| 주소 입력 | `sidebar.address` | sidebar | `#address` | chrome.text #F5F8FE, chrome.glass #25282F, chrome.glassEdge #424348, radii.pill 24px, sizes.field 48px, type.body 16px | #55 |
| 연결 버튼 | `sidebar.connect` | sidebar | `#connect-button` | chrome.glass #25282F, chrome.glassEdge #424348, radii.pill 24px, sizes.control 48px, type.body 16px | #55 |
| 연결 상태 줄 | `sidebar.connection` | sidebar | `#connection` | sidebar.secondary #8C8F94, type.caption 13px | #55 |
| 세션 머리글 | `sidebar.sessions-head` | sidebar | `#sessions-head` | sidebar.secondary #8C8F94, type.header (sidebar section header) 15px | #55 |
| 새 세션 버튼 | `sidebar.new-session` | sidebar | `#new-session` | sidebar.glass #24262B, radii.pill 24px, sizes.control 48px | #55 |
| 세션 목록 | `sidebar.sessions` | sidebar | `#sessions` | list spacing 0 (LazyColumn; rows carry h8) 0px | #55 |
| 세션 행 | `sidebar.session-row` | sidebar | `#sessions button:not(.selected)` | sidebar.text #F3F4F9, sizes.tabRow 56px, Capsule (h/2), type.body 16px | #55 |
| 선택된 세션 행 | `sidebar.session-row.selected` | sidebar | `#sessions button.selected` | sidebar.selected #191A1F, sidebar.text #F3F4F9 | #55 |
| 사이드바 하단 | `sidebar.foot` | sidebar | `#sidebar-foot` | sidebar.secondary #8C8F94, sidebar.divider #2B2C30, type.caption 13px | #55 |
| 탭 스트립 | `tabs` | tabs | `#tabs` | sizes.tabTile (tab capsule) 30px | #55 |
| 탭(비활성) | `tabs.tab` | tabs | `#tabs button:not(.active)` | chrome.glass #25282F, sizes.tabTile 30px, radii.tile 8px, type.body 16px | #55 |
| 탭(활성) | `tabs.tab.active` | tabs | `#tabs button.active` | chrome.glassSelected #3A3D44, chrome.onGlass #F5F8FE | #55 |
| 툴바 | `toolbar` | tabs | `#toolbar` | chrome.divider #2B2C30, space.s8 8px | #55 |
| 툴바 버튼 | `toolbar.button` | tabs | `#toolbar button` | chrome.glass #25282F, chrome.glassEdge #424348, radii.pill 24px, sizes.control 48px, type.body 16px | #55 |
| 패널 영역 | `panes` | panes | `#panes` | backdrop.surface #000000 | #57 |
| 패널 슬롯 여백 | `pane.slot` | panes | `.pane-slot` | sizes.gap 8px | #57 |
| 패널 카드 | `pane` | panes | `#panes .pane:not(.focused)` | chrome.surface #0F1015, chrome.divider #2B2C30, sizes.edge 1px, radii.pane 16px | #57 |
| 포커스 패널 | `pane.focused` | panes | `#panes .pane.focused` | paneFocus over pane fill #5975ac, sizes.paneFocus 2px | #57 |
| 패널 제목 줄 | `pane.title` | panes | `.pane-title` | backdrop.surface #000000, textOnRaised #C2C3C9, pane caption 40 40px, type.caption 13px | #57 |
| 패널 오류 배지 | `pane.status` | panes | `.pane-status` | danger #FF453A, danger #FF453A, radii.badge 11px, type.caption 13px | #57 |
| 스크롤백 배지 | `pane.scroll` | panes | `.pane-scroll` | chrome.accent #7FA6F5, overlay.glass #393D49, radii.badge 11px, type.caption 13px | #57 |
| 복사 모드 힌트 | `pane.copy-hint` | panes | `.copy-hint` | overlay.text #FCFEFF, overlay.glass #393D49, overlay.accent #7FA6F5, radii.pill 24px, type.caption 13px | #57 |
| 패널 컨텍스트 메뉴 | `pane.menu` | panes | `.pane-menu` | overlay.surface #2E323E, overlay.divider #444854, radii.overlay 32px, sizes.menuPadding 6.8px, sizes.menuMinWidth 170px | #57 |
| 메뉴 항목 | `pane.menu-item` | panes | `.pane-menu button` | overlay.text #FCFEFF, sizes.menuItem 48px, radii.pill 24px, type.body 16px | #57 |
| 빈 상태 안내 | `empty` | panes | `#empty` | chrome.secondary #8C8F94, type.caption 13px | #57 |
<!-- census:inventory:end -->

### 인벤토리 밖 요소 (id·측정 대기)

아래는 코드에는 있으나 아직 행이 없는 표면이다. #70이 id를 정하고 #60이 dev 표면에서 여는
경로를 만들면 `INVENTORY` 행으로 승격한다. `unimplemented`는 웹에 마운트되지 않았다는 뜻이다.

| 표면 | 현재 상태 | 필요한 것 | 소유 |
|---|---|---|---|
| 키 바 `.velo-key-bar` | 모듈(`src/term/keybar.ts`)만 있고 화면에 마운트되지 않음 → `unimplemented` | 요소 id, 마운트 지점, 캡처 | #70/#60 (배선은 E6/E9) |
| 커맨드 팔레트 `.velo-palette*` | 모듈 주입 CSS 구현, 앱 셸 미배선 → `unimplemented` | 요소 id, 여는 경로, 캡처 | #70/#60 |
| QR 페어링 `.velo-qr*` | 모듈 주입 CSS 구현, 앱 셸 미배선 → `unimplemented` | 요소 id, 여는 경로, 캡처 | #70/#60 |
| 설정 `.velo-settings*` | 모듈 주입 CSS 구현, 앱 셸 미배선 → `unimplemented` | 요소 id, 여는 경로, 캡처 | #70/#60 |
| 리모트 목록 `.vr*` | 모듈 주입 CSS 구현, 앱 셸 미배선 → `unimplemented` | 요소 id, 여는 경로, 캡처 | #70/#60 |
| 컨텍스트 메뉴 `.velo-menu*` | 모듈 주입 CSS 구현, 패널 메뉴(`.pane-menu`)와 별개 → `unimplemented` | 요소 id, 여는 경로, 캡처 | #70/#60 |
| 업데이트 배너 `.velo-update-banner` | 프로덕션 빌드에서 `src/main.ts`가 마운트, 대기 워커가 없으면 `display:none` → fixture 미포함 | fixture 주입 경로·`INVENTORY` 행 | #105 |

## 요약

<!-- census:counts:start -->
| rows | match | acceptable | mismatch | unimplemented |
|---|---|---|---|---|
| 40 | 18 | 2 | 9 | 11 |
<!-- census:counts:end -->

## 아직 재지 못한 것 (인벤토리 경계)

- **오버레이 화면**: 팔레트·QR·설정·리모트·키맵 메뉴는 각 모듈이 `<style>`을 주입한다. #70이
  요소 id를 정의하고 #60이 dev 표면에서 여는 경로를 만들면 행을 추가한다. 현재 표에 없다고
  구현이 없다는 뜻은 아니다.
- **라벨·상호작용**: 자동 검사는 색·치수·폰트만 잰다. 다음은 산문으로 남긴다: 세션 행의 타일·
  상태 점·부제(Android `TabListRow`)가 웹에는 없음, 상단 탭 스트립은 Android에 없는 웹 고유
  크롬 행, 패널 캡션의 타일·미니맵·줌 라벨 없음, 키 바 없음, 패널 메뉴 항목의 아이콘·구분선 없음.
- **안드로이드 픽셀 대조**: #59의 실기 캡처가 붙기 전까지는 토큰·치수 기준 비교만 한다. 캡처가
  붙으면 행의 `reference`에 캡처 파일·좌표를 추가한다.

## UI PR이 행을 추가하는 방법

1. `docs/design/elements.md`(#70)의 요소 id를 쓴다. 아직 없으면 새 id를 만들고 이 문서의
   인벤토리 표에 나타나게 한다.
2. `scripts/visual/element-census.mjs`의 `INVENTORY`에 한 행을 추가한다: `id`, `element`,
   `area`, `selector`(또는 토큰 `varName`/`literal`), `ref` 검사 목록(색 토큰 또는 Medium 기준
   수치), `followUp` 이슈 번호.
3. 의도적 차이는 `ACCEPTED`에 `id: 사유`를 넣는다. 사유는 PR 본문에도 쓴다. 사유 없는
   `mismatch`는 병합하지 않는다.
4. `node scripts/visual/element-census.mjs`(또는 `--tokens-only`)를 실행해 표를 갱신하고,
   `--check`로 어휘·완전성을 확인한다. PNG와 표 diff를 PR에 첨부한다.
5. 표에서 `mismatch`인 행은 `followUp` 이슈가 소유한다. 해결되면 행의 기준/판정을 갱신한다.

## 후속 이슈

| 이슈 | 범위 |
|---|---|
| #54 | 디자인 토큰·전역 크롬 — 모든 `token.*`과 `shell.*` 행 |
| #55 | 사이드바·탭·툴바 시각 골격 — `sidebar.*`, `tabs.*`, `toolbar.*` 행 |
| #57 | 패널 크롬·복사 모드·메뉴 — `pane.*`, `panes`, `empty` 행 |
| #59 | 안드로이드 실기 캡처 파이프라인과 픽셀 대조 |
| #60 | 웹 비주얼 비교 하네스(dev 표면 자동 열기·diff) |
| #70 | UI 요소 전수 인벤토리(id SSoT) |

## 실행 기록

<!-- census:run:start -->
<!-- 13 token rows, 27 element rows -->
- 실행: `2026-12-09T00:39:23.665Z` (0.3s)
- 소스: fixture: index.html + src/style.css
- 뷰포트: 1440×900, devicePixelRatio 1
- 지표: CIE76 ΔE; 임계값 ΔE 2/4, 길이 1/2 px
- Chrome: Chrome/158.0.8127.107
- 스크린샷: 생략
- 커맨드: `node scripts/visual/element-census.mjs`
<!-- census:run:end -->
