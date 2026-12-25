# Changelog

All notable changes to `@booqy/brand`. Semver: removing or renaming anything
exported from `index.ts` or `styles.css` (a component, a Bar variant, a
`--bq-*` variable or a `bq-` class), or changing a token's meaning, is a
major version. A new token, variant or component is a minor version.

## Unreleased (minor: next version 0.2.0)

- No colour fringe on glass: `--lg-chroma` is 0.02 in every variant and `--lg-chroma-rim` is a neutral light line (was red, blue and yellow). The bend, the bezel and the light rim stay. Guard test `noColourFringe.test.ts`.
- The busy bar's wave stands still while the bar is idle (`bq-bar--is-idle`): it ran unseen on every page.

- Flat buttons (owner 2026-11-30): `--bq-shadow-pill` is `none`, `.bq-btn` no longer lifts on hover, glass controls (`[data-glass='control']`), the tab track and the action bar carry no soft shadow. Guard test `noButtonGlow.test.ts`.

- Real glass instead of frosted glass (owner, 2026-11-29: no CSS blur
  anywhere). New `installLiquidGlass(opts)` (`effects/liquidGlass.ts`) and
  `styles/liquid-glass.css` (in `styles.css` and the static build): a lens
  per `[data-glass]` element bends the sharp backdrop at a thick rounded
  bezel with RGB fringes, a specular rim and a soft shadow; Chromium uses
  `backdrop-filter: url()`, WebKit and Firefox a viewport-aligned copy of
  `--wallpaper`, reduced transparency gets solid surfaces; big panels are
  sliced into 9 pieces and a frame governor flattens lenses on slow GPUs.
  Tokens `--lg-*`, variants panel, bar, pop, control, clear.
- Removed `installGlassFilter` (`effects/glass.ts`, the `#booqy-glass`
  noise filter and `.glass-refract`): call `installLiquidGlass()` instead.
  `.bq-glass`, `Card surface="glass"` (now `data-glass="panel"`) and the tab
  track become liquid glass; `.bq-skel-block` is a flat glass pill (no blur).
  A guard test fails on any blur filter or Gaussian primitive in the package.

- `Select` is deprecated (owner, 2026-11-14: no dropdown opens the system
  menu). It stays a native select so admin and console copies keep building;
  the guest site uses `Select` from `@booqy/site-kit`.
- No pure white (owner, 2026-11-13): palette `white` (#ffffff) is replaced by
  `snow` (#fdfaf6, surfaces, text on dark fills, glass highlights) and `paper`
  (#fbf8f3, receipt paper and the ticket QR plate). Every rgba(255, 255, 255, a)
  token is now rgba(253, 250, 246, a). `--bq-white` is gone: use `--bq-snow` or
  `--bq-paper`, and `rgb(var(--bq-snow-rgb) / a)` for translucent off-white.
Run 0 addendum, task BRK1 (events and tickets, ADR-K; phone agent, ADR-L).

- `Bar variant="live"`: a call in progress (`kind="call"`, green dot,
  "Pågående samtal") or a recording (`kind="recording"`, red dot,
  "Spelas in"); polite status text, optional `detail` (elapsed time) outside
  the live region; reduced motion: static dot.
- `Chip`: a status as text on a tone pair (`neutral/info/success/warning/danger`,
  optional decorative `icon`), for ticket status and call outcome.
- `Card surface="ticket"`: event ticket with mono details, notches and a
  dashed perforation, and a stub with the QR on a white plate (`qr`) and the
  typed code (`code`); follows the theme, the QR stays dark on white.
- Token `--bq-shadow-drop` (a `filter` value per mode) for shapes cut by a
  mask, such as the ticket.
- `brand-lint`: `Chip` joins the catalogue (a local `Chip` is a duplicate).

## 0.1.0 (2026-11-01)

First version (Booqy Run 0, step 8b). Nothing in the apps is migrated yet
except one pilot per app; see `infrastructure/docs/design/DESIGN.md`.

- Tokens from one source (`tokens.json`), generated into CSS variables
  (light, dark, restaurant theme), TS constants, email JSON and Python.
- Effects: glass refraction, liquid fill, count-up, skeletons, receipt print,
  busy store, theme sweep, glide pill, press ripple and the click sound as a
  pre-rendered buffer (with the Safari wake-on-release handling).
- The Bar family: progress, busy, chart, meter (line, ring), tab, nav,
  action, banner.
- Components: Button, LinkButton, Card, Modal, Field, Input, Select,
  Skeleton, Toast, StatTile, Printing, BarChart, ColumnChart, CountUp.
- `brand-lint`: report-only scan per app, blocking for listed globs.
- A no-React build for booqy.se (`dist/static/brand-static-<version>.*`).
