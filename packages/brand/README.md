# @booqy/brand

Booqy's shared brand system: one source of tokens, the effects, one Bar
family and one of each shared component, for admin, the console, the guest
sites (restaurant theme) and booqy.se. The catalogue, when to use what and
the theming model are in `infrastructure/docs/design/DESIGN.md`; how each
repo gets the package is in `infrastructure/docs/adr/ADR-BRAND-sharing.md`.

```tsx
import '@booqy/brand/styles.css'
import { Bar, Button, installPress, installLiquidGlass } from '@booqy/brand'

installPress()
installLiquidGlass({ registry: { panel: '.my-panel', pop: { selector: '.my-menu', over: 'content' } } })

<Bar variant="progress" value={0.5} label="Steg" valueText="3 / 6" />
<Button variant="primary" type="submit">Spara</Button>
```

Glass is real glass, never frosted: `installLiquidGlass()` gives every
`[data-glass="panel|bar|pop|control|clear"]` element (or registry match) a
lens that bends the sharp backdrop at a thick rounded bezel, with a specular
rim and no colour fringe. Chromium bends whatever is behind (`backdrop-filter:
url()`); WebKit and Firefox bend a copy of `--wallpaper` (set it to the same
value as the app's `body::before`), and glass over scrolling content
(`data-glass-over="content"`) is flat tinted glass there. Big panels are
sliced into 9 pieces; `data-glass-shape="sliced"` forces that (keeps
`position: fixed` children working). `prefers-reduced-transparency` gives
solid surfaces. A guard test fails on any blur filter in the package.

Guest sites put `data-bq-theme="restaurant"` on `<html>` (or a container):
the accent and fonts then come from the `--tenant-*` variables that
site-kit's `SiteProvider` sets, already contrast-nudged.

## Scripts

- `npm run tokens`: regenerate `src/generated/*` from `tokens.json`.
- `npm test` (`NODE_OPTIONS=--no-experimental-webstorage` on Node 26),
  `npm run typecheck`, `npm run lint`, `npm run build`.
- `npm run brand-lint -- <paths> [--block <glob>]`: see the script header.

Every class starts with `bq-` and every variable with `--bq-`, so the package
can sit next to an app's own styles while Run 3 migrates them.
