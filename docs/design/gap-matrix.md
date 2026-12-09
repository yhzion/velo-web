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

기본 실행은 `index.html`과 `src/style.css`, `src/term/view.css`로 fixture를 만든다. fixture는
`index.html`의 셸을 그대로 쓰고, 앱이 런타임에 만드는 동적 노드(세션 행·탭·패널 슬롯·패널
제목·오류 배지·스크롤 배지·복사 힌트·패널 메뉴)를 같은 클래스와 대표 표시 상태로 넣는다.
그래서 Rex 서버 없이도 모든 셸 요소를 측정할 수 있다. 고정 뷰포트에서 DOM rect별 PNG를
캡처하고 computed style을 읽는다.

- `--url`은 실제 dev 표면을 잰다. 세션이 연결돼야 생기는 요소는 그 모드에서 `unimplemented`가
  된다(실제 상태를 반영한 정직한 판정).
- `--tokens-only`는 `src/style.css`의 `--*` 값(별칭 사슬 포함)만 읽어 색 토큰 표를 갱신한다.
  요소 표는 마지막 전체 실행 값을 유지한다.
- JSON은 stdout으로 나가고(`--json`으로 파일 저장), 표는 이 문서의 `<!-- census:*:start/end -->`
  마커 사이만 다시 쓴다.
- 기본 스크린샷 경로는 임시 디렉터리이며 실행 기록 블록에 적힌다. PR에는 `--shots`로 고른
  디렉터리의 PNG를 첨부한다.

## 현재 시드 결과 (요약)

셸 기하(#55·#87): 사이드바 320(Medium), 글래스 컨트롤(주소·연결·새 세션·툴바 버튼) 48, 세션
행 56/캡슐(12 시작·6 끝·12 간격), 세션 머리글 36+, 탭 스트립 30/글래스 타일 8, 툴바 72
(12/12/10/6)로 정렬됐다. `sidebar.*`, `tabs.*`, `toolbar.*`는 모두 `match`다.

현재 판정(2026-12-09): 40행이 모두 측정됐고 **match 39, acceptable 1(`pane.title`, #57 사유),
mismatch 0, unimplemented 0**이다. 문서 배경은 `chrome.surface`(ΔE 0), 사이드바 배경은
`--v-sidebar`(#54/#106), 패널 슬롯 8·카드 표면 `#0F1015`·hairline `#2B2C30`·배지 11·메뉴
radius 32/min-width 170·메뉴 항목 radius 24가 Medium 토큰과 일치한다. 토큰 표의 `var()` 별칭도
하네스가 사슬을 해석하므로 `unimplemented`가 없다.

## 요소별 실측 (fixture, 1440×900)

<!-- census:elements:start -->
| element | id | measured | verdict | Δ (web / reference) | follow-up |
|---|---|---|---|---|---|
| 문서 배경 | `shell.body` | 1440×900 @ 0,0 | `match` | chrome.surface ΔE 0.00 (web #0f1015 / ref #0F1015); font-size 0.0px (13 / 13) | #54 |
| 사이드바 | `sidebar` | 320×900 @ 0,0 | `match` | sidebar.surface ΔE 0.00 (web #0b0c11 / ref #0B0C11); width 0.0px (320 / 320); sidebar.divider ΔE 0.00 (web #2b2c30 / ref #2B2C30) | #55 |
| 주소 입력 | `sidebar.address` | 170×48 @ 12,12 | `match` | chrome.text ΔE 0.00 (web #f5f8fe / ref #F5F8FE); chrome.glass ΔE 0.00 (web #25282f / ref #25282F); chrome.glassEdge ΔE 0.00 (web #424348 / ref #424348); radius 0.0px (24 / 24); height 0.0px (48 / 48); font-size 0.0px (16 / 16) | #55 |
| 연결 버튼 | `sidebar.connect` | 63×48 @ 244,12 | `match` | chrome.glass ΔE 0.00 (web #25282f / ref #25282F); chrome.glassEdge ΔE 0.00 (web #424348 / ref #424348); radius 0.0px (24 / 24); height 0.0px (48 / 48); font-size 0.0px (16 / 16) | #55 |
| 연결 상태 줄 | `sidebar.connection` | 295×15 @ 12,68 | `match` | sidebar.secondary ΔE 0.00 (web #8c8f94 / ref #8C8F94); font-size 0.0px (13 / 13) | #55 |
| 세션 머리글 | `sidebar.sessions-head` | 295×48 @ 12,103 | `match` | sidebar.secondary ΔE 0.00 (web #8c8f94 / ref #8C8F94); font-size 0.0px (15 / 15) | #55 |
| 새 세션 버튼 | `sidebar.new-session` | 31×48 @ 276,103 | `match` | sidebar.glass ΔE 0.00 (web #24262b / ref #24262B); radius 0.0px (24 / 24); height 0.0px (48 / 48) | #55 |
| 세션 목록 | `sidebar.sessions` | 295×712 @ 12,159 | `match` | gap 0.0px (0 / 0) | #55 |
| 세션 행 | `sidebar.session-row` | 295×56 @ 12,159 | `match` | sidebar.text ΔE 0.00 (web #f3f4f9 / ref #F3F4F9); height 0.0px (56 / 56); Capsule (h/2) r28.0/h2 28.0; font-size 0.0px (16 / 16) | #55 |
| 선택된 세션 행 | `sidebar.session-row.selected` | 295×56 @ 12,271 | `match` | sidebar.selected ΔE 0.00 (web #191a1f / ref #191A1F); sidebar.text ΔE 0.00 (web #f3f4f9 / ref #F3F4F9) | #55 |
| 사이드바 하단 | `sidebar.foot` | 295×9 @ 12,879 | `match` | sidebar.secondary ΔE 0.00 (web #8c8f94 / ref #8C8F94); sidebar.divider ΔE 0.00 (web #2b2c30 / ref #2B2C30); font-size 0.0px (13 / 13) | #55 |
| 탭 스트립 | `tabs` | 1120×30 @ 320,0 | `match` | min-height 0.0px (30 / 30) | #55 |
| 탭(비활성) | `tabs.tab` | 55×30 @ 328,0 | `match` | chrome.glass ΔE 0.00 (web #25282f / ref #25282F); height 0.0px (30 / 30); radius 0.0px (8 / 8); font-size 0.0px (16 / 16) | #55 |
| 탭(활성) | `tabs.tab.active` | 55×30 @ 387,0 | `match` | chrome.glassSelected ΔE 0.00 (web #3a3d44 / ref #3A3D44); chrome.onGlass ΔE 0.00 (web #f5f8fe / ref #F5F8FE) | #55 |
| 툴바 | `toolbar` | 1120×72 @ 320,30 | `match` | chrome.divider ΔE 0.00 (web #2b2c30 / ref #2B2C30); gap 0.0px (8 / 8) | #55 |
| 툴바 버튼 | `toolbar.button` | 69×48 @ 332,44 | `match` | chrome.glass ΔE 0.00 (web #25282f / ref #25282F); chrome.glassEdge ΔE 0.00 (web #424348 / ref #424348); radius 0.0px (24 / 24); height 0.0px (48 / 48); font-size 0.0px (16 / 16) | #55 |
| 패널 영역 | `panes` | 1120×798 @ 320,102 | `match` | backdrop.surface ΔE 0.00 (web #000000 / ref #000000) | #57 |
| 패널 슬롯 여백 | `pane.slot` | 560×798 @ 320,102 | `match` | padding 0.0px (8 / 8) | #57 |
| 패널 카드 | `pane` | 544×782 @ 328,110 | `match` | chrome.surface ΔE 0.00 (web #0f1015 / ref #0F1015); chrome.divider ΔE 0.00 (web #2b2c30 / ref #2B2C30); border-width 0.0px (1 / 1); radius 0.0px (16 / 16) | #57 |
| 포커스 패널 | `pane.focused` | 544×782 @ 888,110 | `match` | paneFocus over pane fill ΔE 0.80 (web #5974ac a0.70→#000000 / ref #5975ac); border-width -1.0px (1 / 2) | #57 |
| 패널 제목 줄 | `pane.title` | 542×25 @ 329,111 | `acceptable` | backdrop.surface ΔE 5.67 (web #0f1015 / ref #000000); textOnRaised ΔE 19.59 (web #8c8f94 / ref #C2C3C9); height -15.0px (25 / 40); font-size -1.0px (12 / 13) — accepted: 웹 제목 줄은 21px 단일 행이고 배경을 띄운다(Android 캡션 40dp는 타일·미니맵 포함, 지면은 검정); 재설계는 #57 | #57 |
| 패널 오류 배지 | `pane.status` | 134×25 @ 337,858 | `match` | danger ΔE 0.00 (web #ff453a / ref #FF453A); danger ΔE 0.00 (web #ff453a / ref #FF453A); radius 0.0px (11 / 11); font-size 0.0px (13 / 13) | #57 |
| 스크롤백 배지 | `pane.scroll` | 74×25 @ 789,858 | `match` | chrome.accent ΔE 0.00 (web #7fa6f5 / ref #7FA6F5); overlay.glass ΔE 0.00 (web #393d49 / ref #393D49); radius 0.0px (11 / 11); font-size 0.0px (13 / 13) | #57 |
| 복사 모드 힌트 | `pane.copy-hint` | 322×35 @ 439,848 | `match` | overlay.text ΔE 0.00 (web #fcfeff / ref #FCFEFF); overlay.glass ΔE 0.00 (web #393d49 / ref #393D49); overlay.accent ΔE 0.00 (web #7fa6f5 / ref #7FA6F5); radius 0.0px (24 / 24); font-size 0.0px (13 / 13) | #57 |
| 패널 컨텍스트 메뉴 | `pane.menu` | 170×118 @ 329,111 | `match` | overlay.surface ΔE 0.00 (web #2e323e / ref #2E323E); overlay.divider ΔE 0.00 (web #444854 / ref #444854); radius 0.0px (32 / 32); gap 0.0px (6.8 / 6.8); min-width 0.0px (170 / 170) | #57 |
| 메뉴 항목 | `pane.menu-item` | 168×48 @ 330,119 | `match` | overlay.text ΔE 0.00 (web #fcfeff / ref #FCFEFF); height 0.0px (48 / 48); radius 0.0px (24 / 24); font-size 0.0px (16 / 16) | #57 |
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

census는 이 leaf 적용 전후 모두 `40 rows (match 18, acceptable 2, mismatch 9, unimplemented 11)`였다
(#88 시점). chrome.ts가 index.html fixture에 마운트되지 않아 census 수치는 변하지 않았고, 이
leaf의 증거는 위 모듈 fixture 행과 PNG다. 13개 토큰 행의 `unimplemented`는 `:root` 별칭
`--bg` 등이 하네스의 색 추출 regex와 맞지 않던 한계로 #71 표면 범위였으며, #106에서 해소했다.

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

### 스타일 정리·토큰 단일화 실측 (#106)

#54/#57이 남긴 잔여 판정을 정리했다. `src/style.css`의 패널 규칙(카드·제목·상태·스크롤·복사
힌트·메뉴)을 삭제해 `src/term/view.css` 단독 소유로 만들고, 살아남은 view.css 값을 Medium
토큰(카드 표면 `#0F1015`, hairline `#2B2C30`, 배지 11, 메뉴 radius 32/min-width 170/gap 6.8,
메뉴 항목 radius 24)에 맞췄다. `--v-sidebar`가 색과 320 px 폭으로 겹쳐 선언돼 사이드바 배경이
무효가 되던 별칭 충돌은 폭 변수를 `--v-sidebar-w`로 분리했고, 문서 배경은 `chrome.surface`로
바꿨다. `src/design/tokens.ts`의 `sizes`는 `docs/design/tokens.json`의 `mediumDp`와 일치시켰다
(`icon 23.8`, `iconSmall 17`, `overlayPadding 13.6`, `menuWidth 242.25`, `menuMinWidth 170`,
`menuPadding 6.8`, `paletteWidth 357`, `paletteHeight 442`, `overlayMargin 6.8`,
`statusIcon 13.6`, `gaugeStroke 3.66`). census는 fixture에 view.css를 링크하고 `var()` 별칭
사슬을 해석하도록 고쳐, 토큰 행이 실제로 그려지는 색을 잰다.

| 시점 | rows | match | acceptable | mismatch | unimplemented |
|---|---|---|---|---|---|
| #106 이전 | 40 | 18 | 2 | 9 | 11 |
| #106 이후 | 40 | 39 | 1 | 0 | 0 |

증거: `docs/visual/report/106/`(요소 PNG 26장, `census.json`). 남은 `acceptable` 행은
`pane.title`의 기존 수용 사유(#57) 하나다.

## 토큰 차이 (현재 웹 `src/style.css` vs Velo dark)

<!-- census:tokens:start -->
| token | web | reference | ΔE | verdict | follow-up |
|---|---|---|---|---|---|
| `token.chrome.surface` | #0f1015 (var(--bg)) | chrome.surface #0F1015 | 0.00 | `match` | #54 |
| `token.chrome.selected` | #1d1e23 (var(--v-selected)) | chrome.selected #1D1E23 | 0.00 | `match` | #54 |
| `token.chrome.divider` | #2b2c30 (var(--border)) | chrome.divider #2B2C30 | 0.00 | `match` | #54 |
| `token.chrome.text` | #f5f8fe (var(--fg)) | chrome.text #F5F8FE | 0.00 | `match` | #54 |
| `token.chrome.secondary` | #8c8f94 (var(--muted)) | chrome.secondary #8C8F94 | 0.00 | `match` | #54 |
| `token.chrome.accent` | #7fa6f5 (var(--accent)) | chrome.accent #7FA6F5 | 0.00 | `match` | #54 |
| `token.sidebar.surface` | #0b0c11 (var(--v-sidebar)) — tokens.ts: sidebar.surface | sidebar.surface #0B0C11 | 0.00 | `match` | #54 |
| `token.overlay.surface` | #2e323e (var(--v-overlay)) — 오버레이 표면 토큰 | overlay.surface #2E323E | 0.00 | `match` | #54 |
| `token.chrome.glass` | #25282f (var(--surface)) | chrome.glass #25282F | 0.00 | `match` | #54 |
| `token.chrome.glassEdge` | #424348 (var(--v-glass-edge)) | chrome.glassEdge #424348 | 0.00 | `match` | #54 |
| `token.overlay.divider` | #444854 (var(--v-divider-overlay)) | overlay.divider #444854 | 0.00 | `match` | #54 |
| `token.danger` | #ff453a (var(--v-danger)) | danger #FF453A | 0.00 | `match` | #54 |
| `token.field.surface` | #25282f (var(--v-glass)) — input/textarea는 chrome glass | chrome.glass #25282F | 0.00 | `match` | #54 |
<!-- census:tokens:end -->

## 인벤토리 (최소본, #70 대기)

#70(`docs/design/elements.md`)이 병합되면 id를 그 문서에 맞춘다. 현재 인벤토리는 `index.html`,
`src/style.css`, `src/term/view.ts`가 만드는 셸 요소만 담는다. id·선택자·기준·후속 이슈는
하네스의 `INVENTORY`가 단일 소스다.

<!-- census:inventory:start -->
| element | id | area | selector | reference | follow-up |
|---|---|---|---|---|---|
| 전역 배경 | `token.chrome.surface` | token | `var(--bg)` | chrome.surface #0F1015 | #54 |
| 선택 필(pill) | `token.chrome.selected` | token | `var(--v-selected)` | chrome.selected #1D1E23 | #54 |
| 구분선(hairline) | `token.chrome.divider` | token | `var(--border)` | chrome.divider #2B2C30 | #54 |
| 기본 텍스트 | `token.chrome.text` | token | `var(--fg)` | chrome.text #F5F8FE | #54 |
| 보조 텍스트 | `token.chrome.secondary` | token | `var(--muted)` | chrome.secondary #8C8F94 | #54 |
| 액센트 | `token.chrome.accent` | token | `var(--accent)` | chrome.accent #7FA6F5 | #54 |
| 사이드바 배경 | `token.sidebar.surface` | token | `var(--v-sidebar)` | sidebar.surface #0B0C11 | #54 |
| 오버레이 표면 | `token.overlay.surface` | token | `var(--v-overlay)` | overlay.surface #2E323E | #54 |
| 글래스 컨트롤 채움 | `token.chrome.glass` | token | `var(--surface)` | chrome.glass #25282F | #54 |
| 글래스 테두리 | `token.chrome.glassEdge` | token | `var(--v-glass-edge)` | chrome.glassEdge #424348 | #54 |
| 오버레이 구분선 | `token.overlay.divider` | token | `var(--v-divider-overlay)` | overlay.divider #444854 | #54 |
| 위험/오류 | `token.danger` | token | `var(--v-danger)` | danger #FF453A | #54 |
| 입력 필드 채움 | `token.field.surface` | token | `var(--v-glass)` | chrome.glass #25282F | #54 |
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
| 키 바 `.velo-keybar*` | 앱 셸이 `#keybar-host`에 `KeyBar`를 마운트하고 포커스 패널의 `TerminalView.keyBarHost`(#104)로 전환 | INVENTORY 행(#70), 키 상태 캡처 | #70/#60 |
| 커맨드 팔레트 `.velo-palette*` | Ctrl+Shift+P·사이드바 버튼으로 열림, 세션·탭·원격·액션 검색 | INVENTORY 행(#70) | #70/#60 |
| QR 페어링 `.velo-qr*` | 사이드바 QR 버튼 / 주소 입력 옆 QR로 열림 | INVENTORY 행(#70) | #70/#60 |
| 설정 `.velo-settings*` | 사이드바 설정 버튼으로 열림 | INVENTORY 행(#70) | #70/#60 |
| 리모트 목록 `.vr*` | 사이드바 '원격 관리'·'+ 원격 추가'로 열림 | INVENTORY 행(#70) | #70/#60 |
| 컨텍스트 메뉴 `.velo-menu*` | 세션 행·탭 우클릭으로 열림(패널 메뉴 `.pane-menu`와 별개) | INVENTORY 행(#70) | #70/#60 |
| 업데이트 배너 `.velo-update-banner` | 프로덕션 빌드에서 `src/main.ts`가 마운트, 대기 워커가 없으면 `display:none` → fixture 미포함 | fixture 주입 경로·`INVENTORY` 행 | #105 |

## 패널 도구 (#104, 캔버스·동적 표면 — census 밖)

링크·찾기·업로드·clear/reset 메뉴는 캔버스 위에 그리거나 세션 상태에 따라 생기는 표면이라
`element-census`의 fixture가 잴 수 없다. 아래 값은 실제 Rex 샌드박스에 연결한 dev 표면
(`127.0.0.1:41744`)을 CDP로 몰아 측정한 것이고, PNG는 `docs/visual/report/104/`에 있다.

| 요소 | id | 기준(안드로이드) | 웹 실측 | 판정 | 증거 |
|---|---|---|---|---|---|
| 찾기 바 | `pane.find-bar` | `PaneSearchBar.kt`: 검색 필드 + 이전/다음 + 닫기, 상태 줄(`No matches`/`N of M`) | flex 행, overlay.surface #2E323E·divider #444854, 입력 13px, 상태 `2개 중 1번째`/`11개 중 2번째` | `match` | `find-bar.png`, `find-next.png` |
| 일치 하이라이트 | `pane.find-match` | 코어가 선택을 옮긴다 | 화면 셀 위 accent tint 0.18(현재 0.42 + 2px accent underline), 셀 좌표 정합 | `acceptable` — wasm ABI의 `find`가 없어 화면 범위만 검색, 코어 선택 대신 오버레이 | `find-bar.png` |
| 링크 밑줄 | `pane.link-underline` | `markLink`/`pressLink`: 링크 셀 밑줄, 탭이 연다 | hover 시 `cursor:pointer` + 링크 셀 2px accent 밑줄, 탭 700ms 유지 | `match` | `link-hover.png` |
| 링크 열기 | `term.link` | `http(s)`/`mailto` 직접, 원격 loopback은 포워딩, 경로는 다운로드 | url→새 탭, localhost→`/forward/<port><path>`, file→data 스트림 다운로드 저장 | `match` | `link-hover.png`, `download.png` |
| 패널 알림 | `pane.notice` | 업로드/다운로드 진행 알림 + 취소 | 하단 글래스 알약, 진행률·파일명·취소 | `match` | `upload.png` |
| 업로드 | `pane.upload` | 클립보드/드롭/파일 선택 → `upload_begin` + bytes | 붙여넣기·드롭·메뉴 업로드 모두 `rex.data.bytes.v1`로 전송, 서버가 경로를 터미널에 입력(`uploaded: true`) | `match` | `upload.png` |
| 메뉴(링크/지우기) | `pane.menu` | Open link / Copy link / Copy / Paste / Select all, 팔레트의 Clear·Reset | 링크 열기·링크 복사·복사·붙여넣기·파일 업로드·화면 지우기·터미널 초기화·전체 선택(8항목) | `match` | `pane-menu.png` |
| clear / reset | `pane.clear` | `block_creator.list`의 clear/reset 게이트 | 능력 목록이 `clear`·`reset`을 줄 때만 노출, clear는 현재 줄 유지(311→303자), reset은 화면을 비움(0자) | `match` | `clear.png` |


## E12 앱 셸 배선 (#102)

2026-12-09에 앱 셸(`src/app/app.ts`, `index.html`)이 위 모듈을 실제 화면에 연결했다. 연결→
세션→탭→패널→입력 흐름과 connect/status/pane 동작은 그대로이고 e2e 8/8이 통과한다. 배선된
표면과 캡처(모두 `docs/visual/report/102/`):

| 표면 | 여는 경로 | 캡처 |
|---|---|---|
| 원격 관리(#14) | 사이드바 '원격 관리' / '+ 원격 추가' | `remotes.png` |
| QR 페어링(#16) | 사이드바 'QR로 연결', 주소 입력 옆 QR | `qr.png` |
| 설정(#15) | 사이드바 톱니 | `settings.png` |
| 커맨드 팔레트(#39·#40) | Ctrl+Shift+P, 사이드바 터미널 버튼 | `palette.png` |
| 세션·창 메뉴(#20·#18) | 세션 행·탭 우클릭 | `window-menu.png` |
| 미니맵·전체 화면(#22) | 툴바 눈 버튼(포커스 패널) | `minimap.png` |
| 활동(#32) | 사이드바 눈 버튼 | `activity.png` |
| 복사 모드 툴바 | 툴바 복사 버튼·Ctrl+Shift+F10 | `copy-mode.png` |
| 키 바(#24) | `#keybar-host` 마운트, 포커스 패널의 `TerminalView.keyBarHost`(#104) | `shell-connected.png` |

Rex 이벤트는 #103의 훅을 그대로 쓴다: `onPrompt`→프롬프트 오버레이, `onBlockEvent`·
`onActivityPoll`→활동 상태·배지, `onAlert`→알림 센터. 알림·요청 폴링은 앱이 자체 소켓을
만들지 않고 `RexClient`의 `request`/`pollActivity`를 통과한다.


### 캔버스 요소 (census 밖, 픽셀 측정)

터미널 셀은 `<canvas class="pane-canvas">`에 그려져 DOM 선택자가 없다. `element-census`는 잴 수
없으므로 `INVENTORY`에 넣지 않으며 위 counts에도 들어가지 않는다. 아래 값은
`docs/visual/terminal-selection/fixture.html`의 합성 ABI-2 프레임(8×4, 48×64 셀, 기본
`#FFFFFF`/`#000000`)을 헤드리스 Chrome으로 그려 픽셀을 읽은 결과다(`proof.json`). 기준은
velo-android `native/src/term/Renderer.zig`의 `buildRow`다.

| 요소 | id | 기준 | 웹 실측 | 판정 | 근거 |
|---|---|---|---|---|---|
| 선택 셀 | `term.selection-tint` (역사적 id) | 선택은 fg/bg를 뒤집는다(`inverse = INVERSE xor selected`), 색조 없음 | 기본 셀 선택: bg `#FFFFFF`(전 fg)·글자 `#000000`(전 bg); 명시 셀 선택: bg `#FF453A`(전 fg)·글자 `#25282F`(전 bg). 이전 웹은 accent tint `#2C3A56`/`#445474` | `match` | `docs/visual/terminal-selection/{before,after}.png`, `proof.json` |
| 선택 셀의 빈 칸 | `term.selection-tint` | 선택된 공백 셀도 배경을 뒤집는다 | 선택 행 전체가 전 fg 색으로 채워짐(빈 칸 포함) | `match` | `proof.json` (`selected.default.corner`) |
| faint | `term.canvas` | fg 알파 140/255 (`Renderer.zig`: `fg_a = 140`) | 140/255. 선택 시 bg `#7FA6F5` 위 faint 글자 core `#3B4D72` | `match` | `proof.json` (`faintGlyphCoreAfter`) |
| bold | `term.canvas` | 굵은 face, 색은 현재 fg | 700 weight, 선택 셀 bg `#FF9F0A`(전 fg) 유지 | `match` | `proof.json` (`selected.bold.bg`) |
| underline·strike·overline | `term.canvas` | 장식선은 현재(반전 후) fg | 비선택 underline `#00FF00`, 선택 underline `#000000`(전 bg) | `match` | `proof.json` (`selected.underline`) |

`DrawOptions.selectionColor`는 호출부 호환을 위해 남아 있지만 더 이상 칠하지 않는다(선택은
반전이지 tint가 아니다). `src/term/view.ts`에서 이 인자를 지우는 일은 그 파일을 소유한 통합
이슈(#26 이후)가 맡는다.

## 요약

<!-- census:counts:start -->
| rows | match | acceptable | mismatch | unimplemented |
|---|---|---|---|---|
| 40 | 39 | 1 | 0 | 0 |
<!-- census:counts:end -->

## 아직 재지 못한 것 (인벤토리 경계)

- **오버레이 화면**: 앱 셸(#102)이 팔레트·QR·설정·리모트·키 바·컨텍스트 메뉴를 실제로 연다.
  각 모듈이 `<style>`을 주입하므로 `INVENTORY` 행(요소 id·여는 경로)은 #70/#60이 소유한다.
  현재 표에 없다고 구현이 없다는 뜻은 아니다.
- **라벨·상호작용**: 자동 검사는 색·치수·폰트만 잰다. 다음은 산문으로 남긴다: 세션 행의 타일·
  상태 점·부제(Android `TabListRow`)가 웹에는 없음, 상단 탭 스트립은 Android에 없는 웹 고유
  크롬 행, 패널 메뉴 항목의 아이콘·구분선 없음. 미니맵은 `전체 화면 n/m` 라벨을, 키 바는
  툴바 역할과 매크로 편집기를 갖는다.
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
| #106 | 스타일 정리·토큰 단일화 — `token.*`·`shell.*`·`pane.*` 잔여 mismatch 0 |
| #59 | 안드로이드 실기 캡처 파이프라인과 픽셀 대조 |
| #60 | 웹 비주얼 비교 하네스(dev 표면 자동 열기·diff) |
| #70 | UI 요소 전수 인벤토리(id SSoT) |

## 실행 기록

<!-- census:run:start -->
<!-- 13 token rows, 27 element rows -->
- 실행: `2026-12-09T01:22:08.886Z` (1.6s)
- 소스: fixture: index.html + src/style.css + src/term/view.css
- 뷰포트: 1440×900, devicePixelRatio 1
- 지표: CIE76 ΔE; 임계값 ΔE 2/4, 길이 1/2 px
- Chrome: Chrome/158.0.8127.107
- 스크린샷: 26개 · `/tmp/velo-census-shots-qNHVWT/shots`
- 커맨드: `node scripts/visual/element-census.mjs`
<!-- census:run:end -->
