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
