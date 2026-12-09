# velo-web agent guide

Browser Rex client. `docs/parity.md` maps Velo's Android features to web verdicts and epics.
Issue-driven: one leaf issue = one branch = one PR. Do not push to `main`.

## Setup

```sh
git worktree add ../velo-web-wt/<issue> -b leaf/<issue> origin/main
cd ../velo-web-wt/<issue>
ln -s /home/feel_so_good/yhzion/velo-web/node_modules node_modules
```

## Gates (must pass before PR)

```sh
npx tsc --noEmit
npm run build
```

Live check (optional, sandbox): dev server `npm run dev -- --host 0.0.0.0 --port 41731`,
Rex sandbox on 127.0.0.1:47311, drive headless Chrome with a CDP script; see
`docs/parity.md` and the velo-web-rex-browser-client skill.

## Rules

- Edit only the files the issue owns. New modules go in the paths the issue names.
- Export a small typed API; integration into `src/app/app.ts`, `src/rex/client.ts`, or
  `src/term/view.ts` belongs to the integration issue that owns that file, unless the
  leaf issue explicitly owns it.
- No new dependencies without the issue naming them.
- Keep the wasm ABI stable: ABI 2 exports live in velo-android/native/src/wasm.zig, not here.
- PR body: `Closes #<issue>`, what changed, gates run, screenshot/evidence for UI.
- Korean UI copy, English identifiers. Match existing code style.

## Design fidelity (required for every UI change)

- The reference is Velo for Android (velo-android Compose UI + docs/media screenshots).
  Design tokens, type scale, spacing, corner radii, icon shapes and state colors come from
  `docs/design/android-baseline.md` and `docs/design/tokens.json` once they land. Never
  invent a color, spacing, radius, or icon when the baseline has one.
- Dark chrome, dense terminal-first layout: sidebar 240 dp scaled, 1 px borders, 11–13 px
  chrome text, monospace terminal, accent from the baseline. Match the Android hierarchy
  (sidebar → tabs → toolbar → panes → status strips), not a new visual language.
- Every UI PR states the reference screen or component it matches and attaches screenshots
  of the web result next to the Android reference (or to the baseline tokens when no
  screenshot exists), plus the diff when a visual harness exists.
- Interaction must feel the same: same labels, same menu items, same focus order, same
  keyboard shortcuts as the Android build. Copy mode, palette, settings and pane chrome
  reuse the Android naming.
- Every UI PR updates the rows it touches in `docs/design/gap-matrix.md` (element, reference
  value or screenshot, measured web value, verdict, remaining diff) and attaches the
  matching element captures. A PR that changes an element without a gap-matrix row is not
  ready to merge.
- Work element by element from `docs/design/elements.md`; a visual gap of ΔE > 2 or a
  geometry/font difference beyond 1 px must be fixed or explicitly accepted in the matrix
  with the reason.
