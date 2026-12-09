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

색 토큰: `chrome.surface` ΔE 0.76(`match`), `selected` 3.30 / `divider` 3.60 / `sidebar.surface`
2.84(`acceptable` 밴드), `chrome.text` 6.28 / `chrome.secondary` 6.17 / `accent` 39.19 /
`overlay.surface` 12.08(`mismatch`). 웹은 오버레이에 `--surface`를 재사용하고 accent가 청록이라
Velo의 파랑과 크게 벌어진다. `--border`는 glass edge/overlay divider보다도 어둡다.
또 `#sidebar`, input 배경, 패널 채움 등이 토큰이 아닌 리터럴이다.

치수: 사이드바 240 px vs 기준 320, 컨트롤 높이 ≈30 vs 48, 버튼/필드 radius 6 vs pill 24, 세션 행
높이 ≈28 vs 최소 56, 패널 radius 0 vs 16, 포커스 테두리 1 vs 2, 캡션 줄 21 vs 40, 메뉴 radius 6 vs
overlay 32. 판정은 `mismatch`이며 각각 #55(사이드바·탭·툴바), #57(패널·메뉴·힌트)가 소유한다.

## 요소별 실측 (fixture, 1440×900)

<!-- census:elements:start -->
| element | id | measured | verdict | Δ (web / reference) | follow-up |
|---|---|---|---|---|---|
| 문서 배경 | `shell.body` | 1440×900 @ 0,0 | `match` | chrome.surface ΔE 0.76 (web #101014 / ref #0F1015); font-size 0.0px (13 / 13) | #54 |
| 사이드바 | `sidebar` | 240×900 @ 0,0 | `mismatch` | sidebar.surface ΔE 2.84 (web #131318 / ref #0B0C11); width -80.0px (240 / 320); sidebar.divider ΔE 3.60 (web #2a2a33 / ref #2B2C30) | #55 |
| 주소 입력 | `sidebar.address` | 171×30 @ 10,10 | `mismatch` | chrome.text ΔE 6.28 (web #e6e6ea / ref #F5F8FE); chrome.glass ΔE 13.05 (web #0c0c10 / ref #25282F); chrome.glassEdge ΔE 11.50 (web #2a2a33 / ref #424348); radius -18.0px (6 / 24); height -17.8px (30.1875 / 48); font-size -3.0px (13 / 16) | #55 |
| 연결 버튼 | `sidebar.connect` | 42×30 @ 187,10 | `mismatch` | chrome.glass ΔE 7.22 (web #191921 / ref #25282F); chrome.glassEdge ΔE 11.50 (web #2a2a33 / ref #424348); radius -18.0px (6 / 24); height -17.8px (30.1875 / 48); font-size -3.0px (13 / 16) | #55 |
| 연결 상태 줄 | `sidebar.connection` | 219×17 @ 10,48 | `mismatch` | sidebar.secondary ΔE 6.17 (web #9a9aa6 / ref #8C8F94); font-size -1.0px (12 / 13) | #55 |
| 세션 머리글 | `sidebar.sessions-head` | 219×19 @ 10,77 | `mismatch` | sidebar.secondary ΔE 6.17 (web #9a9aa6 / ref #8C8F94); font-size -3.0px (12 / 15) | #55 |
| 새 세션 버튼 | `sidebar.new-session` | 24×19 @ 205,77 | `mismatch` | sidebar.glass ΔE 6.62 (web #191921 / ref #24262B); radius -18.0px (6 / 24); height -29.2px (18.796875 / 48) | #55 |
| 세션 목록 | `sidebar.sessions` | 219×769 @ 10,104 | `acceptable` | gap +2.0px (2 / 0) | #55 |
| 세션 행 | `sidebar.session-row` | 219×28 @ 10,104 | `mismatch` | sidebar.text ΔE 4.88 (web #e6e6ea / ref #F3F4F9); height -27.8px (28.1875 / 56); Capsule (h/2) r6.0/h2 14.1; font-size -3.0px (13 / 16) | #55 |
| 선택된 세션 행 | `sidebar.session-row.selected` | 219×28 @ 10,164 | `mismatch` | sidebar.selected ΔE 2.35 (web #191921 / ref #191A1F); sidebar.text ΔE 38.04 (web #58c4dc / ref #F3F4F9) | #55 |
| 사이드바 하단 | `sidebar.foot` | 219×9 @ 10,881 | `mismatch` | sidebar.secondary ΔE 6.17 (web #9a9aa6 / ref #8C8F94); sidebar.divider ΔE 3.60 (web #2a2a33 / ref #2B2C30); font-size -2.0px (11 / 13) | #55 |
| 탭 스트립 | `tabs` | 1200×34 @ 240,0 | `mismatch` | min-height +4.0px (34 / 30) | #55 |
| 탭(비활성) | `tabs.tab` | 42×28 @ 248,6 | `mismatch` | chrome.glass ΔE 11.62 (web #101014 a0.00→#101014 / ref #25282F); height -1.8px (28.1875 / 30); radius -2.0px (6 / 8); font-size -3.0px (13 / 16) | #55 |
| 탭(활성) | `tabs.tab.active` | 42×28 @ 292,6 | `mismatch` | chrome.glassSelected ΔE 16.75 (web #191921 / ref #3A3D44); chrome.onGlass ΔE 38.16 (web #58c4dc / ref #F5F8FE) | #55 |
| 툴바 | `toolbar` | 1200×41 @ 240,34 | `acceptable` | chrome.divider ΔE 3.60 (web #2a2a33 / ref #2B2C30); gap -2.0px (6 / 8) | #55 |
| 툴바 버튼 | `toolbar.button` | 46×28 @ 248,40 | `mismatch` | chrome.glass ΔE 7.22 (web #191921 / ref #25282F); chrome.glassEdge ΔE 11.50 (web #2a2a33 / ref #424348); radius -18.0px (6 / 24); height -19.8px (28.1875 / 48); font-size -3.0px (13 / 16) | #55 |
| 패널 영역 | `panes` | 1200×825 @ 240,75 | `mismatch` | backdrop.surface ΔE 5.37 (web #101014 a0.00→#101014 / ref #000000) | #57 |
| 패널 슬롯 여백 | `pane.slot` | 600×825 @ 240,75 | `mismatch` | padding -6.0px (2 / 8) | #57 |
| 패널 카드 | `pane` | 596×821 @ 242,77 | `mismatch` | chrome.surface ΔE 5.67 (web #000000 / ref #0F1015); chrome.divider ΔE 3.60 (web #2a2a33 / ref #2B2C30); border-width 0.0px (1 / 1); radius -16.0px (0 / 16) | #57 |
| 포커스 패널 | `pane.focused` | 596×821 @ 842,77 | `mismatch` | paneFocus over pane fill ΔE 39.94 (web #58c4dc / ref #5975ac); border-width -1.0px (1 / 2) | #57 |
| 패널 제목 줄 | `pane.title` | 594×21 @ 243,78 | `acceptable` | backdrop.surface ΔE 8.74 (web #16161c / ref #000000); textOnRaised ΔE 15.34 (web #9a9aa6 / ref #C2C3C9); height -19.0px (21 / 40); font-size -2.0px (11 / 13) — accepted: 웹 제목 줄은 21px 단일 행이고 배경을 띄운다(Android 캡션 40dp는 타일·미니맵 포함, 지면은 검정); 재설계는 #57 | #57 |
| 패널 오류 배지 | `pane.status` | 112×21 @ 249,870 | `mismatch` | danger ΔE 39.23 (web #e06c75 / ref #FF453A); danger ΔE 39.23 (web #e06c75 / ref #FF453A); radius -7.0px (4 / 11); font-size -2.0px (11 / 13) | #57 |
| 스크롤백 배지 | `pane.scroll` | 62×21 @ 767,868 | `mismatch` | chrome.accent ΔE 39.19 (web #58c4dc / ref #7FA6F5); overlay.glass ΔE 24.80 (web #07070a a0.85→#000000 / ref #393D49); radius -1.0px (10 / 11); font-size -2.0px (11 / 13) | #57 |
| 복사 모드 힌트 | `pane.copy-hint` | 578×23 @ 251,866 | `mismatch` | overlay.text ΔE 8.32 (web #e6e6ea / ref #FCFEFF); overlay.glass ΔE 14.11 (web #12252c a0.92→#000000 / ref #393D49); overlay.accent ΔE 39.19 (web #58c4dc / ref #7FA6F5); radius -18.0px (6 / 24); font-size -2.0px (11 / 13) | #57 |
| 패널 컨텍스트 메뉴 | `pane.menu` | 76×68 @ 243,78 | `mismatch` | overlay.surface ΔE 12.08 (web #191921 / ref #2E323E); overlay.divider ΔE 13.42 (web #2a2a33 / ref #444854); radius -26.0px (6 / 32); gap -4.8px (2 / 6.8); min-width -170.0px (0 / 170) | #57 |
| 메뉴 항목 | `pane.menu-item` | 66×28 @ 248,83 | `mismatch` | overlay.text ΔE 8.32 (web #e6e6ea / ref #FCFEFF); height -19.8px (28.1875 / 48); radius -18.0px (6 / 24); font-size -3.0px (13 / 16) | #57 |
| 빈 상태 안내 | `empty` | 0×0 @ 0,0 | `mismatch` | chrome.secondary ΔE 6.17 (web #9a9aa6 / ref #8C8F94); font-size 0.0px (13 / 13) | #57 |
<!-- census:elements:end -->

## 토큰 차이 (현재 웹 `src/style.css` vs Velo dark)

<!-- census:tokens:start -->
| token | web | reference | ΔE | verdict | follow-up |
|---|---|---|---|---|---|
| `token.chrome.surface` | #101014 (var(--bg)) | chrome.surface #0F1015 | 0.76 | `match` | #54 |
| `token.chrome.selected` | #191921 (var(--surface)) | chrome.selected #1D1E23 | 3.30 | `acceptable` | #54 |
| `token.chrome.divider` | #2a2a33 (var(--border)) | chrome.divider #2B2C30 | 3.60 | `acceptable` | #54 |
| `token.chrome.text` | #e6e6ea (var(--fg)) | chrome.text #F5F8FE | 6.28 | `mismatch` | #54 |
| `token.chrome.secondary` | #9a9aa6 (var(--muted)) | chrome.secondary #8C8F94 | 6.17 | `mismatch` | #54 |
| `token.chrome.accent` | #58c4dc (var(--accent)) | chrome.accent #7FA6F5 | 39.19 | `mismatch` | #54 |
| `token.sidebar.surface` | #131318 (literal) — #sidebar의 리터럴(토큰 아님) | sidebar.surface #0B0C11 | 2.84 | `acceptable` | #54 |
| `token.overlay.surface` | #191921 (var(--surface)) — 웹은 오버레이에 chrome --surface 재사용 | overlay.surface #2E323E | 12.08 | `mismatch` | #54 |
| `token.chrome.glass` | #191921 (var(--surface)) | chrome.glass #25282F | 7.22 | `mismatch` | #54 |
| `token.chrome.glassEdge` | #2a2a33 (var(--border)) | chrome.glassEdge #424348 | 11.50 | `mismatch` | #54 |
| `token.overlay.divider` | #2a2a33 (var(--border)) | overlay.divider #444854 | 13.42 | `mismatch` | #54 |
| `token.danger` | #e06c75 (var(--danger)) | danger #FF453A | 39.23 | `mismatch` | #54 |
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

## 요약

<!-- census:counts:start -->
| rows | match | acceptable | mismatch | unimplemented |
|---|---|---|---|---|
| 40 | 2 | 6 | 32 | 0 |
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
- 실행: `2026-12-09T00:26:26.252Z` (1.6s)
- 소스: fixture: index.html + src/style.css
- 뷰포트: 1440×900, devicePixelRatio 1
- 지표: CIE76 ΔE; 임계값 ΔE 2/4, 길이 1/2 px
- Chrome: Chrome/158.0.8127.107
- 스크린샷: 26개 · `/tmp/velo-census-shots`
- 커맨드: `node scripts/visual/element-census.mjs`
<!-- census:run:end -->
