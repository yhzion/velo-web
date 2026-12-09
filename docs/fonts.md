# Fonts

The browser build vendors the same terminal faces Velo for Android ships in
`app/src/main/assets/fonts/`:

| File | Use | License |
|---|---|---|
| `JetBrainsMono-Regular.ttf`, `JetBrainsMono-Bold.ttf` | default terminal text | OFL-1.1 (`JetBrainsMono-OFL.txt`) |
| `D2CodingLigature-Regular.ttf` | Hangul in the terminal | OFL-1.1 (`D2Coding-OFL.txt`) |
| `OpenMonoNerd-Regular.ttf` | Nerd Font icons in terminal text and UI titles | OFL-1.1 (`OpenMono-OFL.txt`) |

`src/style.css` declares them with `@font-face` from `/fonts/`; `src/term/render.ts`
draws the grid with `"JetBrains Mono", "D2Coding", "OpenMono Nerd", …`, so a glyph the
stock face lacks (Powerline, Devicons, Font Awesome, …) falls back to OpenMono Nerd per
glyph, exactly like the Android build. `src/main.ts` preloads all three faces before boot
so the first frames never flash tofu.

UI chrome and session/tab titles use the system UI font first and `"OpenMono Nerd"` last,
so titles that carry a Nerd Font icon (omp's title, for example) render the icon while the
rest of the text keeps the interface font.

`PROVENANCE.txt` and the per-face license files are kept beside the fonts in `public/fonts/`.
An imported font (Settings → Appearance → Font in Android; `src/term/fonts.ts` here) is a
future option; the vendored set is the default.
