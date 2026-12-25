/**
 * Booqy liquid glass: real glass instead of frosted glass. What is behind a
 * glass surface stays sharp; a thick rounded bezel bends and magnifies it
 * toward the rim (stripes and windows curve around the edge), the middle is
 * almost undistorted, and a thin specular rim and a soft shadow come from CSS
 * (styles/liquid-glass.css). The rim shows no colour fringe.
 * There is no blur anywhere: no blur filter and no Gaussian filter primitive.
 *
 * A lens per element: a rounded-rect bezel displacement map (canvas -> PNG
 * data URL) feeds an SVG filter with displacement passes (R, G and B; --lg-chroma
 * is their difference, too small to show as colour) and a centre veil
 * (tint behind text, clear at the rim).
 *
 * Two lens shapes:
 *   whole   small surfaces (menus, pills, dialogs, bars): one filter on the
 *           element, one map per size bucket.
 *   sliced  big or tall surfaces (main panels, long sections) and anything
 *           with data-glass-shape="sliced": 9 pieces. Corners and edges carry
 *           the lens with tiny size-independent maps; the centre has no filter
 *           at all (just the veil). Cost follows the bezel area, a resize never
 *           builds a map, and the element itself has no backdrop-filter (so
 *           position: fixed children still measure from the window).
 *
 * Modes on <html data-lg>:
 *   backdrop  Chromium/Electron: backdrop-filter: url(#lg-...) bends whatever is behind.
 *   mirror    WebKit (all iOS browsers) and Firefox: a copy of the wallpaper
 *             (var(--wallpaper)) inside the element, aligned to the viewport,
 *             gets filter: url(#lg-...). Glass over scrolling content
 *             (data-glass-over="content"), glass in glass, void elements and
 *             scroll containers are flat glass: tint, rim, no lens.
 *   off       prefers-reduced-transparency: solid surfaces, no filters.
 *
 * Engine rules that each fixed a real bug in the prototype (keep them):
 *  1. filter region objectBoundingBox 0/0/1/1, primitiveUnits userSpaceOnUse,
 *     and feImage without x/y/width/height (WebKit paints nothing else).
 *     Colour space: sRGB for backdrop-filter (Chromium), linearRGB for the
 *     mirror lens (WebKit): with sRGB WebKit flattens the displaced copy into
 *     a near-uniform block, a hard seam under each corner and edge piece.
 *  2. Mirror DOM: lens (filter) > clip (overflow hidden, contain paint) > wall.
 *  3. Shape clip from B via a discrete feComponentTransfer, not a x255 matrix.
 *  4. No will-change and no 3D transform on .lg-wall (escapes the filter in WebKit).
 *  5. The filter clips its own output to the rounded rect (WebKit does not).
 *  6. Refraction capped at 0.42 x bezel with the quadratic profile (no fold back).
 *  7. Chromium detection /(Chrome|Chromium|Edg)\/\d+/ minus CriOS/EdgiOS/FxiOS.
 *  8. Wallpaper height from a hidden 100lvh probe (stable while iOS toolbars move).
 *  9. Big surfaces are sliced.
 * 10. A sliced element has backdrop-filter: none itself (CSS).
 * 11. Side-strip clamping quantised to 256 px.
 * 12. Mirror walls re-align on animationend, transitionend and body resize.
 * 13. Veil colours converted to rgba() in JS, never color-mix().
 * 14. Theme or token change rebuilds the lens; flat/off items stay as they are.
 */

const SVGNS = 'http://www.w3.org/2000/svg'
// Discrete alpha table: 0 for B = 0, 1 for B >= 1/255.
const STEP_TABLE = '0' + ' 1'.repeat(255)
export const PIECES = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'] as const
export type Piece = (typeof PIECES)[number]
type Row = 't' | 'm' | 'b'
type Col = 'l' | 'm' | 'r'
const GRID: Record<Piece, { row: Row; col: Col }> = {
  tl: { row: 't', col: 'l' }, t: { row: 't', col: 'm' }, tr: { row: 't', col: 'r' },
  l: { row: 'm', col: 'l' }, c: { row: 'm', col: 'm' }, r: { row: 'm', col: 'r' },
  bl: { row: 'b', col: 'l' }, b: { row: 'b', col: 'm' }, br: { row: 'b', col: 'r' },
}

export type GlassVariant = 'panel' | 'bar' | 'pop' | 'control' | 'clear'
export type GlassMode = 'backdrop' | 'mirror' | 'off'
export interface GlassRegistryEntry {
  selector: string
  /** 'content': floats over scrolling content (flat glass in WebKit). */
  over?: 'wallpaper' | 'content'
  /** 'sliced': always the 9-piece lens (keeps position: fixed children working in Chromium). */
  shape?: 'sliced'
}
export interface LiquidGlassOptions {
  /** Elements that get a lens (default '[data-glass]'). */
  selector?: string
  /**
   * Attributes that, when they change on an element, re-run the registry for
   * it (e.g. data-glide set by a script after the element was inserted).
   * data-bq-glide is always watched.
   */
  watch?: string[]
  /** Tags elements by CSS selector with data-glass="<variant>" (CSS-only surfaces, injected nodes). */
  registry?: Partial<Record<GlassVariant, string | GlassRegistryEntry | Array<string | GlassRegistryEntry>>>
}
export interface LiquidGlassStats {
  elements: number
  sliced: number
  filters: number
  maps: number
}
export interface LiquidGlass {
  readonly mode: GlassMode | null
  refresh(el?: Element): void
  destroy(): void
  stats(): LiquidGlassStats
}

/** The brand's own glass classes, tagged in every app that installs the engine. */
export const BRAND_REGISTRY: NonNullable<LiquidGlassOptions['registry']> = {
  panel: ['.bq-glass', '.bq-card--glass'],
  control: { selector: ".bq-bar--tab[data-bq-glide='track']", over: 'content' },
}

// ---------------------------------------------------------------- mode
/** Mode for a user agent (pure, for tests). */
export function modeFor(ua: string, reducedTransparency = false): GlassMode {
  if (reducedTransparency) return 'off'
  // iOS Chrome/Edge/Firefox are WebKit (CriOS/EdgiOS/FxiOS): no url() backdrop there.
  // No \b before Chrome: HeadlessChrome/123 must count as Chromium.
  const chromium = /(Chrome|Chromium|Edg)\/\d+/.test(ua) && !/(CriOS|EdgiOS|FxiOS)\//.test(ua)
  return chromium ? 'backdrop' : 'mirror'
}

function detectMode(): GlassMode {
  const forced = document.documentElement.getAttribute('data-lg-force')
  if (forced === 'backdrop' || forced === 'mirror' || forced === 'off') return forced
  const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-transparency: reduce)').matches
  return modeFor(navigator.userAgent, reduced)
}

// ---------------------------------------------------------------- maps
/** Size bucket: ~2 % steps (min 4 px), so one map serves many sizes (stretched by at most 1 %). */
export function bucket(v: number): number {
  const step = Math.max(4, Math.round((v * 0.02) / 4) * 4)
  return Math.max(step, Math.round(v / step) * step)
}

// Convex lens profile: 0 at the inner end of the bezel, 1 at the rim.
// Quadratic so the slope is bounded: with refract <= 0.42 * bezel the sample
// position never folds back (max ~6x magnification right at the rim).
function profile(t: number): number {
  return t * t
}
function smooth(t: number): number {
  return t * t * (3 - 2 * t)
}

/**
 * One map texel for point (px, py) in a w x h rounded rect (radius rr) into d at i.
 * R/G: displacement along the inward edge normal (128 = none). B: 0 outside the
 * shape, 1..255 = centre weight for the veil (1 at the rim, 255 in the middle).
 * Alpha is always 255 (a premultiplied map would corrupt R/G at the edge).
 */
export function texel(px: number, py: number, w: number, h: number, rr: number, bezel: number, d: Uint8ClampedArray | number[], i: number): void {
  const hw = w / 2
  const hh = h / 2
  const dx = px - hw
  const ax = Math.abs(dx)
  const qx = ax - (hw - rr)
  const sx = dx < 0 ? -1 : 1
  const dy = py - hh
  const ay = Math.abs(dy)
  const qy = ay - (hh - rr)
  const sy = dy < 0 ? -1 : 1
  let sd: number
  let nx: number
  let ny: number
  if (qx > 0 && qy > 0) {
    const L = Math.hypot(qx, qy)
    sd = L - rr
    nx = qx / L
    ny = qy / L
  } else if (qx > qy) {
    sd = qx - rr
    nx = 1
    ny = 0
  } else {
    sd = qy - rr
    nx = 0
    ny = 1
  }
  const dist = -sd // distance inside the edge
  let R = 128
  let G = 128
  let B = 255
  if (dist < 0) {
    B = 0
  } else if (dist < bezel) {
    const t = 1 - dist / bezel // 1 at the rim
    const m = profile(t)
    // Sample inward (toward the centre): the rim magnifies and bends the
    // backdrop toward the edge, and never samples outside the element.
    R = 128 - sx * nx * m * 127
    G = 128 - sy * ny * m * 127
    B = 1 + 254 * (1 - smooth(t))
  }
  d[i] = R
  d[i + 1] = G
  d[i + 2] = B
  d[i + 3] = 255
}

/** Pixels of a whole-element map (cw x ch at scale s for a bw x bh rect). */
export function fillWholeMap(d: Uint8ClampedArray | number[], cw: number, ch: number, s: number, bw: number, bh: number, r: number, bezel: number): void {
  const rr = Math.min(r, bw / 2, bh / 2)
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) texel((x + 0.5) / s, (y + 0.5) / s, bw, bh, rr, bezel, d, (y * cw + x) * 4)
}

/** Size of a piece map: corners K x K (device scale), edges 2 x K or K x 2. */
export function pieceMapSize(piece: Piece, K: number, s: number): { cw: number; ch: number } {
  const g = GRID[piece]
  return { cw: g.col === 'm' ? 2 : Math.round(K * s), ch: g.row === 'm' ? 2 : Math.round(K * s) }
}

/**
 * Pixels of a piece map for a sliced lens. Size depends only on K
 * (= max(radius, bezel)), never on the element. fadeSides (mirror mode): the
 * side strips are clear glass there, so corners fade their sideways (R)
 * displacement to zero at the seam with the strip.
 */
export function fillPieceMap(d: Uint8ClampedArray | number[], piece: Piece, K: number, s: number, r: number, bezel: number, fadeSides: boolean): void {
  const V = 4 * K // virtual rect big enough for every piece
  const g = GRID[piece]
  const horiz = g.col === 'm'
  const vert = g.row === 'm'
  const corner = !horiz && !vert
  const { cw, ch } = pieceMapSize(piece, K, s)
  const ox = g.col === 'l' ? 0 : g.col === 'r' ? V - K : 2 * K
  const oy = g.row === 't' ? 0 : g.row === 'b' ? V - K : 2 * K
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const px = horiz ? ox : ox + (x + 0.5) / s
      const py = vert ? oy : oy + (y + 0.5) / s
      const i = (y * cw + x) * 4
      texel(px, py, V, V, r, bezel, d, i)
      if (fadeSides && corner) {
        const ly = g.row === 't' ? K - (y + 0.5) / s : (y + 0.5) / s // distance from the seam
        const f = smooth(Math.max(0, Math.min(1, ly / (K * 0.6))))
        d[i] = 128 + (Number(d[i]) - 128) * f
      }
    }
  }
}

const mapCache = new Map<string, string>()

function toUrl(cw: number, ch: number, fill: (d: Uint8ClampedArray) => void): string {
  const cv = document.createElement('canvas')
  cv.width = cw
  cv.height = ch
  const ctx = cv.getContext('2d')
  if (!ctx) return ''
  const img = ctx.createImageData(cw, ch)
  fill(img.data)
  ctx.putImageData(img, 0, 0)
  return cv.toDataURL('image/png')
}

function buildMap(bw: number, bh: number, r: number, bezel: number): string {
  const key = `w${bw}x${bh}r${r}b${bezel}`
  const hit = mapCache.get(key)
  if (hit) return hit
  const s = bw * bh > 160000 ? 0.5 : 1 // big: half resolution
  const cw = Math.max(2, Math.round(bw * s))
  const ch = Math.max(2, Math.round(bh * s))
  const url = toUrl(cw, ch, (d) => fillWholeMap(d, cw, ch, s, bw, bh, r, bezel))
  mapCache.set(key, url)
  return url
}

function buildPieceMap(piece: Piece, K: number, r: number, bezel: number, fadeSides: boolean): string {
  const key = `p${piece}k${K}r${r}b${bezel}${fadeSides ? 'f' : ''}`
  const hit = mapCache.get(key)
  if (hit) return hit
  const s = Math.min(2, window.devicePixelRatio || 1) // tiny maps: render at device scale
  const { cw, ch } = pieceMapSize(piece, K, s)
  const url = toUrl(cw, ch, (d) => fillPieceMap(d, piece, K, s, r, bezel, fadeSides))
  mapCache.set(key, url)
  return url
}

// ---------------------------------------------------------------- filters
interface LensConfig {
  radius: number
  bezel: number
  refract: number
  chroma: number
  sat: number
  veil: string
  veilCenter: number
  veilRim: number
  position: string
  scroller: boolean
  borderTop: number
  borderLeft: number
  borderBottom: number
}

const filters = new Map<string, { el: SVGFilterElement; refs: number; used: number }>()
const MAX_FILTERS = 96
const BIG_AREA = 400000 // px^2, about 800 x 500
let svgRoot: SVGSVGElement | null = null

function ensureSvg(): SVGSVGElement {
  if (svgRoot && svgRoot.isConnected) return svgRoot
  svgRoot = document.createElementNS(SVGNS, 'svg')
  svgRoot.setAttribute('aria-hidden', 'true')
  svgRoot.setAttribute('width', '0')
  svgRoot.setAttribute('height', '0')
  svgRoot.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none'
  svgRoot.id = 'booqy-liquid-glass'
  document.body.appendChild(svgRoot)
  return svgRoot
}

function node(tag: string, attrs: Record<string, string | number>, parent?: Element): SVGElement {
  const n = document.createElementNS(SVGNS, tag)
  for (const k in attrs) n.setAttribute(k, String(attrs[k]))
  if (parent) parent.appendChild(n)
  return n
}

function hash(str: string): string {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

/**
 * The lens filter graph (pure DOM, for tests): feImage(map), 1 or 3
 * displacement passes (3 when chroma is set), saturation, centre veil, shape clip.
 */
export function createLensFilter(id: string, map: string, refract: number, chroma: number, cfg: { sat: number; veil: string; veilCenter: number; veilRim: number }, space: 'sRGB' | 'linearRGB' = 'sRGB'): SVGFilterElement {
  const el = node('filter', {
    id,
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    filterUnits: 'objectBoundingBox',
    primitiveUnits: 'userSpaceOnUse',
    'color-interpolation-filters': space,
  }) as SVGFilterElement
  node('feImage', { href: map, preserveAspectRatio: 'none', result: 'map' }, el)
  const S = refract * 2 // max shift = scale / 2
  // Under half a pixel the three passes round to different pixels: single
  // coloured dots along every sharp line. One pass is clean (and cheaper).
  const c = S * chroma < 1 ? 0 : chroma
  if (c > 0) {
    const passes: Array<[string, number, string]> = [
      ['R', S * (1 - c), '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['G', S, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['B', S * (1 + c), '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0'],
    ]
    for (const [ch, scale, values] of passes) {
      node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: scale.toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: `d${ch}` }, el)
      node('feColorMatrix', { in: `d${ch}`, type: 'matrix', values, result: `c${ch}` }, el)
    }
    node('feComposite', { in: 'cR', in2: 'cG', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: 'rg' }, el)
    node('feComposite', { in: 'rg', in2: 'cB', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: 'lens' }, el)
  } else {
    node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: S.toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: 'lens' }, el)
  }
  node('feColorMatrix', { in: 'lens', type: 'saturate', values: cfg.sat, result: 'sat' }, el)
  // Centre veil: alpha = rim + (centre - rim) * B (B is 1 in the middle, ~0 at the rim).
  const vc = cfg.veilCenter
  const vr = cfg.veilRim
  // shape = B > 0. A discrete table instead of a x255 matrix: WebKit leaves
  // out-of-range matrix results unclamped and the final 'in' then paints nothing.
  node('feColorMatrix', { in: 'map', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0', result: 'sb' }, el)
  const ct = node('feComponentTransfer', { in: 'sb', result: 'shape' }, el)
  node('feFuncA', { type: 'discrete', tableValues: STEP_TABLE }, ct)
  node('feColorMatrix', { in: 'map', type: 'matrix', values: `0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 ${(vc - vr).toFixed(3)} 0 0`, result: 'vb' }, el)
  node('feComposite', { in: 'vb', in2: 'shape', operator: 'arithmetic', k1: 0, k2: 1, k3: vr.toFixed(3), k4: 0, result: 'va' }, el)
  node('feFlood', { 'flood-color': cfg.veil, 'flood-opacity': 1, result: 'vf' }, el)
  node('feComposite', { in: 'vf', in2: 'va', operator: 'in', result: 'veil' }, el)
  node('feComposite', { in: 'veil', in2: 'sat', operator: 'over', result: 'glass' }, el)
  node('feComposite', { in: 'glass', in2: 'shape', operator: 'in' }, el)
  return el
}

function makeFilter(key: string, map: () => string, refract: number, chroma: number, cfg: LensConfig): string {
  const space = state?.mode === 'mirror' ? 'linearRGB' : 'sRGB'
  const id = `lg-${hash(`${key}|${space}`)}`
  const f = filters.get(id)
  if (f) {
    f.refs++
    f.used = Date.now()
    return id
  }
  const el = createLensFilter(id, map(), refract, chroma, cfg, space)
  ensureSvg().appendChild(el)
  filters.set(id, { el, refs: 1, used: Date.now() })
  gcFilters()
  return id
}

/** Radius, bezel and refraction for a w x h element (pure, for tests). */
export function lensParams(w: number, h: number, cfg: { radius: number; bezel: number; refract: number; sat: number; veil: string; veilCenter: number; veilRim: number }) {
  const r = Math.round(Math.min(cfg.radius, w / 2, h / 2))
  const bezel = Math.round(Math.max(4, Math.min(cfg.bezel, Math.min(w, h) * 0.38)))
  const refract = Math.min(cfg.refract, bezel * 0.42)
  const cfgKey = [cfg.sat, cfg.veil, cfg.veilCenter, cfg.veilRim].join('|')
  return { r, bezel, refract, cfgKey }
}

function wholeFilter(w: number, h: number, cfg: LensConfig): string {
  const p = lensParams(w, h, cfg)
  const bw = bucket(w)
  const bh = bucket(h)
  const rb = Math.round((p.r * bw) / w) // radius scaled into the bucket
  // Big surfaces: one displacement pass instead of three.
  const chroma = w * h > BIG_AREA ? 0 : cfg.chroma
  const key = ['w', bw, bh, rb, p.bezel, p.refract, chroma, p.cfgKey].join('|')
  return makeFilter(key, () => buildMap(bw, bh, rb, p.bezel), p.refract, chroma, cfg)
}

function release(id: string): void {
  const f = filters.get(id)
  if (f) f.refs = Math.max(0, f.refs - 1)
}

function gcFilters(): void {
  if (filters.size <= MAX_FILTERS) return
  const idle: Array<[number, string]> = []
  filters.forEach((f, id) => {
    if (!f.refs) idle.push([f.used, id])
  })
  idle.sort((a, b) => a[0] - b[0])
  while (filters.size > MAX_FILTERS && idle.length) {
    const id = idle.shift()![1]
    filters.get(id)!.el.remove()
    filters.delete(id)
  }
}

// ---------------------------------------------------------------- elements
type ItemKind = 'backdrop' | 'mirror' | 'flat' | 'off'
interface PieceRef {
  name: Piece | 'whole'
  el: HTMLElement
  wall: HTMLElement | null
  x?: number
  y?: number
}
interface Item {
  el: HTMLElement
  ids: string[]
  w: number
  h: number
  K: number
  lens: HTMLElement | null
  pieces: PieceRef[] | null
  kind: ItemKind
  shape: 'whole' | 'sliced' | null
  sig: string
  visible: boolean
  dirty: boolean
  scroller: boolean
  forceSliced: boolean
  over: 'wallpaper' | 'content'
  cl: string | null
  /** Border widths (read at build). Glass goes on a div, never a <fieldset>: WebKit lays out its absolute children under the legend. */
  border: { top: number; left: number; bottom: number }
}

const items = new Map<Element, Item>()

function num(cs: CSSStyleDeclaration, name: string, fallback: number): number {
  const v = parseFloat(cs.getPropertyValue(name))
  return isNaN(v) ? fallback : v
}

function readConfig(el: Element): LensConfig {
  const cs = getComputedStyle(el)
  return {
    radius: parseFloat(cs.borderTopLeftRadius) || 0,
    bezel: num(cs, '--lg-bezel', 30),
    refract: num(cs, '--lg-refract', 12),
    chroma: num(cs, '--lg-chroma', 0.02),
    sat: num(cs, '--lg-sat', 1.2),
    veil: (cs.getPropertyValue('--lg-veil') || '#fdfaf6').trim(),
    veilCenter: num(cs, '--lg-veil-center', 0.5),
    veilRim: num(cs, '--lg-veil-rim', 0.05),
    position: cs.position,
    scroller: /(auto|scroll)/.test(`${cs.overflowY} ${cs.overflowX}`),
    borderTop: parseFloat(cs.borderTopWidth) || 0,
    borderLeft: parseFloat(cs.borderLeftWidth) || 0,
    borderBottom: parseFloat(cs.borderBottomWidth) || 0,
  }
}

// Any CSS colour + alpha -> rgba() (no color-mix: iOS 15 has none).
let colorCtx: CanvasRenderingContext2D | null = null
/** rgba() for a CSS colour times alpha a. Hex and rgb()/rgba() are parsed directly; other syntaxes via canvas. */
export function withAlpha(color: string, a: number): string {
  let c = color.trim()
  if (!/^#|^rgba?\(/i.test(c)) {
    if (!colorCtx && typeof document !== 'undefined') colorCtx = document.createElement('canvas').getContext('2d')
    if (colorCtx) {
      colorCtx.fillStyle = '#000'
      colorCtx.fillStyle = c
      c = String(colorCtx.fillStyle)
    }
  }
  let r = 0
  let g = 0
  let b = 0
  let a0 = 1
  if (c.charAt(0) === '#') {
    let hex = c.slice(1)
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map((x) => x + x).join('')
    r = parseInt(hex.slice(0, 2), 16)
    g = parseInt(hex.slice(2, 4), 16)
    b = parseInt(hex.slice(4, 6), 16)
    if (hex.length === 8) a0 = parseInt(hex.slice(6, 8), 16) / 255
  } else {
    const m = c.match(/[\d.]+%?/g) ?? ['0', '0', '0']
    r = +m[0]
    g = +m[1]
    b = +m[2]
    if (m[3] != null) a0 = m[3].endsWith('%') ? parseFloat(m[3]) / 100 : +m[3]
  }
  return `rgba(${r},${g},${b},${+(a * a0).toFixed(3)})`
}

function span(cls: string, parent?: HTMLElement): HTMLElement {
  const s = document.createElement('span')
  s.className = cls
  if (parent) parent.appendChild(s)
  return s
}

/** Whole or sliced for an item (pure, for tests). */
export function chooseShape(o: { w: number; h: number; K: number; viewportH: number; scroller: boolean; forceSliced: boolean }): 'whole' | 'sliced' {
  if (o.w < 2 * o.K + 8 || o.h < 2 * o.K + 8) return 'whole'
  if (o.forceSliced) return 'sliced'
  if (o.scroller) return 'whole'
  return o.h > o.viewportH * 0.9 || o.w * o.h > BIG_AREA ? 'sliced' : 'whole'
}

// ---------------------------------------------------------------- state
interface State {
  mode: GlassMode
  selector: string
  registry: Array<[GlassVariant, GlassRegistryEntry]>
  opts: LiquidGlassOptions
  probe: HTMLElement
  ro: ResizeObserver
  io: IntersectionObserver
  mo: MutationObserver
  themeMo: MutationObserver
}
let state: State | null = null

// Glass inside glass always sits over content: in WebKit a wallpaper copy
// there would punch a hole through the parent's veil.
function overOf(el: Element): 'wallpaper' | 'content' {
  const nested = !!el.parentElement?.closest('[data-glass]')
  return nested || el.getAttribute('data-glass-over') === 'content' ? 'content' : 'wallpaper'
}

function attach(el: HTMLElement): void {
  if (!state || items.has(el)) return
  const over = overOf(el)
  // Void elements cannot hold the lens spans.
  const isVoid = /^(INPUT|TEXTAREA|SELECT|IMG|VIDEO|CANVAS|IFRAME)$/.test(el.tagName)
  // CSS hook (liquid-glass.css): a denser centre over scrolling content. Set
  // before the tokens are read.
  el.setAttribute('data-lg-over', over)
  const cfg = readConfig(el)
  let kind: ItemKind = 'backdrop'
  if (state.mode === 'off') kind = 'off'
  // A lens inside a scroll container scrolls away with the content: flat in
  // WebKit; Chromium puts the filter on the element itself.
  else if (state.mode === 'mirror') kind = over === 'content' || isVoid || cfg.scroller ? 'flat' : 'mirror'
  const item: Item = {
    el,
    ids: [],
    w: 0,
    h: 0,
    K: 0,
    lens: null,
    pieces: null,
    kind,
    shape: null,
    sig: '',
    visible: true,
    dirty: false,
    scroller: cfg.scroller,
    forceSliced: !isVoid && el.getAttribute('data-glass-shape') === 'sliced',
    over,
    cl: null,
    border: { top: cfg.borderTop, left: cfg.borderLeft, bottom: cfg.borderBottom },
  }
  items.set(el, item)
  el.setAttribute('data-lg-el', kind)
  if (cfg.scroller && state.mode === 'mirror' && over !== 'content' && typeof console !== 'undefined') {
    console.warn('[liquid-glass] scroll container shown as flat glass in WebKit; move scrolling to an inner wrapper for the lens', el)
  }
  if (kind === 'off' || kind === 'flat') return
  if (cfg.position === 'static' && !isVoid) el.style.position = 'relative'
  state.ro.observe(el)
  state.io.observe(el)
  schedule(item)
}

function clearLens(item: Item): void {
  item.ids.forEach(release)
  item.ids = []
  item.lens?.remove()
  item.lens = null
  item.pieces = null
  item.shape = null
  item.el.style.removeProperty('--lg-filter')
  item.el.removeAttribute('data-lg-shape')
}

function detach(el: Element): void {
  const item = items.get(el)
  if (!item || !state) return
  clearLens(item)
  state.ro.unobserve(el)
  state.io.unobserve(el)
  el.removeAttribute('data-lg-el')
  el.removeAttribute('data-lg-over')
  items.delete(el)
}

function buildWhole(item: Item, w: number, h: number, cfg: LensConfig): void {
  const id = wholeFilter(w, h, cfg)
  const val = `url(#${id})`
  if (item.kind === 'backdrop') {
    item.el.style.setProperty('--lg-filter', val)
  } else {
    const lens = span('lg-lens')
    lens.setAttribute('aria-hidden', 'true')
    // lens (filter) > clip (overflow hidden + contain: paint) > wall. WebKit
    // sizes the filter region from the painted content; without the
    // contained clip a moved wall shifts the whole lens.
    const clip = span('lg-clip', lens)
    const wall = span('lg-wall', clip)
    lens.style.filter = val
    item.el.insertBefore(lens, item.el.firstChild)
    item.lens = lens
    item.pieces = [{ name: 'whole', el: lens, wall }]
  }
  item.ids = [id]
}

function buildSliced(item: Item, w: number, h: number, cfg0: LensConfig): void {
  const p = lensParams(w, h, cfg0)
  const K = Math.max(p.r, p.bezel)
  const lens = span('lg-lens lg-lens--sliced')
  lens.setAttribute('aria-hidden', 'true')
  const ids: string[] = []
  const pieces: PieceRef[] = []
  // Sliced lenses skip saturation (the centre has no filter at all, the real
  // backdrop shows through its veil, so a saturated rim would leave a seam).
  // The R/B difference stays: it is zero at the inner end of the bezel.
  const cfg: LensConfig = { ...cfg0, sat: 1 }
  const veilCss = withAlpha(cfg.veil, cfg.veilCenter)
  for (const name of PIECES) {
    const pc = span(`lg-p lg-p--${name}`, lens)
    const piece: PieceRef = { name, el: pc, wall: null }
    if (name === 'c') {
      // Centre: no displacement, no filter, no wallpaper copy: just the veil
      // (B = 255 in the maps). Costs nothing per frame.
      pc.style.background = veilCss
      pieces.push(piece)
      continue
    }
    if (item.kind === 'mirror' && (name === 'l' || name === 'r')) {
      // WebKit re-runs a filter whenever its wallpaper copy moves, and the long
      // side strips of a panel that scrolls with the page cost ~30 ms per
      // frame. Sides stay clear glass with the veil ramp (the map's: rim alpha
      // at the edge, smoothstep to the centre alpha over the bezel).
      const stops = [0, 0.25, 0.5, 0.75, 1].map((q) => {
        const t = 1 - q
        return `${withAlpha(cfg.veil, cfg.veilRim + (cfg.veilCenter - cfg.veilRim) * (1 - smooth(t)))} ${Math.round(q * p.bezel)}px`
      })
      pc.style.background = `linear-gradient(to ${name === 'l' ? 'right' : 'left'}, ${stops.join(', ')})`
      pieces.push(piece)
      continue
    }
    const fade = item.kind === 'mirror'
    const key = ['p', name, K, p.r, p.bezel, p.refract, cfg.chroma, p.cfgKey, fade].join('|')
    const id = makeFilter(key, () => buildPieceMap(name, K, p.r, p.bezel, fade), p.refract, cfg.chroma, cfg)
    ids.push(id)
    const val = `url(#${id})`
    if (item.kind === 'backdrop') {
      pc.style.setProperty('-webkit-backdrop-filter', val)
      pc.style.setProperty('backdrop-filter', val)
    } else {
      pc.style.filter = val
      piece.wall = span('lg-wall', span('lg-clip', pc))
    }
    pieces.push(piece)
  }
  lens.style.setProperty('--lg-k', `${K}px`)
  item.el.insertBefore(lens, item.el.firstChild)
  item.el.setAttribute('data-lg-shape', 'sliced')
  item.lens = lens
  item.pieces = pieces
  item.ids = ids
  item.K = K
}

const pending = new Set<Item>()
let rafId = 0
function schedule(item: Item): void {
  pending.add(item)
  if (!rafId) rafId = requestAnimationFrame(flush)
}

function flush(): void {
  rafId = 0
  const list = Array.from(pending)
  pending.clear()
  if (!state) return
  if (!viewport.h) measureViewport()
  // Read phase.
  const reads = list.map((item) => ({ item, w: Math.round(item.el.offsetWidth), h: Math.round(item.el.offsetHeight), cfg: readConfig(item.el) }))
  // Write phase.
  for (const r of reads) {
    const item = r.item
    if (!item.el.isConnected || !r.w || !r.h || !items.has(item.el)) continue
    if (item.kind !== 'backdrop' && item.kind !== 'mirror') continue // flat (governor) or off
    const p = lensParams(r.w, r.h, r.cfg)
    const K = Math.max(p.r, p.bezel)
    const shape = chooseShape({ w: r.w, h: r.h, K, viewportH: viewport.h, scroller: item.scroller, forceSliced: item.forceSliced })
    const sig = [shape, p.r, p.bezel, p.refract, r.cfg.chroma, p.cfgKey].join('|')
    // Sliced lenses are size independent: a resize only moves pieces (CSS).
    if (!item.dirty && item.shape === 'sliced' && shape === 'sliced' && item.sig === sig) {
      item.w = r.w
      item.h = r.h
      continue
    }
    if (!item.dirty && item.shape === 'whole' && shape === 'whole' && item.sig === sig && bucket(r.w) === bucket(item.w) && bucket(r.h) === bucket(item.h)) {
      item.w = r.w
      item.h = r.h
      continue
    }
    clearLens(item)
    if (shape === 'sliced') buildSliced(item, r.w, r.h, r.cfg)
    else buildWhole(item, r.w, r.h, r.cfg)
    item.border = { top: r.cfg.borderTop, left: r.cfg.borderLeft, bottom: r.cfg.borderBottom }
    item.shape = shape
    item.sig = sig
    item.w = r.w
    item.h = r.h
    item.dirty = false
    item.cl = null
    item.pieces?.forEach((pc) => {
      pc.x = undefined
      pc.y = undefined
    })
  }
  align()
}

// ---------------------------------------------------------------- scroll alignment
// Mirror: move each wall so the copy lines up with the fixed wallpaper.
// Sliced (both modes): clamp the l/c/r pieces to the viewport plus a margin,
// so a 6000 px tall panel only renders the part that is on screen.
const viewport = { w: 0, h: 0 }
// Half a viewport: a fling scroll never shows an unrendered band.
function margin(): number {
  return Math.max(160, Math.round(viewport.h / 2))
}
function measureViewport(): void {
  const probe = state?.probe
  viewport.w = document.documentElement.clientWidth
  viewport.h = probe?.offsetHeight || window.innerHeight
  document.documentElement.style.setProperty('--lg-vw', `${viewport.w}px`)
  document.documentElement.style.setProperty('--lg-vh', `${viewport.h}px`)
}

let alignRaf = 0
function onScroll(): void {
  if (!alignRaf) {
    alignRaf = requestAnimationFrame(() => {
      alignRaf = 0
      align()
    })
  }
}

// ---------------------------------------------------------------- frame governor
// Safety net for slow GPUs (old Windows laptops, mid Android, old iPhones):
// while the user scrolls, sample frame times; if the median of 40 frames is
// over 25 ms, turn a third of the lenses into flat glass (over-content first,
// then the smallest) and repeat while still slow. <html data-lg-degraded="n">
// records it. Opt out for measurements with <html data-lg-governor="off">.
const gov = { frames: [] as number[], last: 0, until: 0, raf: 0 }
function onScrollSample(): void {
  if (document.documentElement.getAttribute('data-lg-governor') === 'off') return
  gov.until = performance.now() + 300
  if (!gov.raf) gov.raf = requestAnimationFrame(sample)
}
function sample(t: number): void {
  if (gov.last) gov.frames.push(t - gov.last)
  gov.last = t
  if (gov.frames.length >= 40) {
    const sorted = gov.frames.slice().sort((a, b) => a - b)
    gov.frames = []
    if (sorted[20] > 25) degrade()
  }
  if (state && performance.now() < gov.until) gov.raf = requestAnimationFrame(sample)
  else {
    gov.raf = 0
    gov.last = 0
    gov.frames = []
  }
}
function degrade(): void {
  if (!state) return
  const live: Item[] = []
  items.forEach((it) => {
    if (it.kind === 'backdrop' || it.kind === 'mirror') live.push(it)
  })
  if (!live.length) return
  live.sort((a, b) => Number(b.over === 'content') - Number(a.over === 'content') || a.w * a.h - b.w * b.h)
  for (const it of live.slice(0, Math.ceil(live.length / 3))) {
    clearLens(it)
    it.kind = 'flat'
    it.el.setAttribute('data-lg-el', 'flat')
    state.ro.unobserve(it.el)
  }
  const html = document.documentElement
  html.setAttribute('data-lg-degraded', String((Number(html.getAttribute('data-lg-degraded')) || 0) + 1))
}

function align(): void {
  if (!state) return
  const todo: Array<[Item, number, number]> = []
  items.forEach((item) => {
    if (!item.visible || !item.lens) return
    if (item.kind !== 'mirror' && item.shape !== 'sliced') return
    const rect = item.el.getBoundingClientRect()
    todo.push([item, rect.left + item.border.left, rect.top + item.border.top])
  })
  for (const [item, left, top] of todo) {
    if (item.shape === 'sliced') {
      const K = item.K
      const h = item.h
      // Visible band of the middle row, in element coordinates, quantised to
      // 256 px (each size change re-creates the filter buffers in WebKit).
      const M = margin()
      const Q = 256
      const y0 = Math.max(K, Math.floor((-top - M) / Q) * Q)
      let y1 = Math.min(h - K, Math.ceil((viewport.h - top + M) / Q) * Q)
      if (y1 < y0) y1 = y0
      const cl = `${y0}:${y1}`
      if (item.cl !== cl) {
        item.cl = cl
        item.lens!.style.setProperty('--lg-y0', `${y0}px`)
        item.lens!.style.setProperty('--lg-y1', `${h - y1}px`)
      }
      if (item.kind !== 'mirror') continue
      const w = item.w
      for (const pc of item.pieces!) {
        if (pc.name === 'whole') continue
        const g = GRID[pc.name]
        const ox = g.col === 'l' ? 0 : g.col === 'r' ? w - K : K
        const oy = g.row === 't' ? 0 : g.row === 'b' ? h - K : y0
        setWall(pc, -Math.round((left + ox) * 2) / 2, -Math.round((top + oy) * 2) / 2)
      }
    } else {
      setWall(item.pieces![0], -Math.round(left * 2) / 2, -Math.round(top * 2) / 2)
    }
  }
}

function setWall(pc: PieceRef, x: number, y: number): void {
  if (!pc.wall || (pc.x === x && pc.y === y)) return
  pc.x = x
  pc.y = y
  pc.wall.style.transform = `translate(${x}px,${y}px)`
}

// ---------------------------------------------------------------- install
function normaliseRegistry(reg: LiquidGlassOptions['registry'] | undefined): Array<[GlassVariant, GlassRegistryEntry]> {
  const out: Array<[GlassVariant, GlassRegistryEntry]> = []
  if (!reg) return out
  for (const variant of Object.keys(reg) as GlassVariant[]) {
    const spec = reg[variant]
    if (!spec) continue
    for (const e of Array.isArray(spec) ? spec : [spec]) out.push([variant, typeof e === 'string' ? { selector: e } : e])
  }
  return out
}

function tag(root: Element): void {
  if (!state) return
  for (const [variant, spec] of state.registry) {
    const mark = (n: Element) => {
      if (!n.hasAttribute('data-glass')) n.setAttribute('data-glass', variant)
      if (spec.over && !n.hasAttribute('data-glass-over')) n.setAttribute('data-glass-over', spec.over)
      if (spec.shape && !n.hasAttribute('data-glass-shape')) n.setAttribute('data-glass-shape', spec.shape)
    }
    if (root.matches(spec.selector)) mark(root)
    root.querySelectorAll(spec.selector).forEach(mark)
  }
}

function scan(root: Element): void {
  if (!state || root.nodeType !== 1) return
  tag(root)
  const sel = state.selector
  if (root.matches(sel)) attach(root as HTMLElement)
  root.querySelectorAll<HTMLElement>(sel).forEach(attach)
}

let listeners: Array<[EventTarget, string, EventListener, AddEventListenerOptions | boolean]> = []
function listen(target: EventTarget, type: string, fn: EventListener, opts: AddEventListenerOptions | boolean): void {
  target.addEventListener(type, fn, opts)
  listeners.push([target, type, fn, opts])
}

const api: LiquidGlass = {
  get mode() {
    return state ? state.mode : null
  },
  refresh,
  destroy,
  stats() {
    let sliced = 0
    items.forEach((it) => {
      if (it.shape === 'sliced') sliced++
    })
    return { elements: items.size, sliced, filters: filters.size, maps: mapCache.size }
  },
}

/**
 * Installs the glass engine once per page (later calls return the same
 * handle). Elements opt in with data-glass="panel|bar|pop|control|clear" or
 * through the registry; the brand's own .bq-glass, .bq-card--glass and tab
 * track are always registered. Safe without a DOM (returns a no-op handle).
 */
export function installLiquidGlass(opts: LiquidGlassOptions = {}): LiquidGlass {
  if (state || typeof document === 'undefined' || typeof window === 'undefined') return api
  if (typeof ResizeObserver === 'undefined' || typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return api
  const selector = opts.selector ?? '[data-glass]'
  const html = document.documentElement
  const mode = detectMode()
  html.setAttribute('data-lg', mode)

  const probe = document.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:100lvh;visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)

  const ro = new ResizeObserver((entries) => {
    for (const e of entries) {
      if (e.target === document.body) {
        onScroll()
        continue
      }
      const it = items.get(e.target)
      if (it) schedule(it)
    }
  })
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const it = items.get(e.target)
        if (it) it.visible = e.isIntersecting
      }
      onScroll()
    },
    { rootMargin: '200px' },
  )
  const mo = new MutationObserver((records) => {
    for (const rec of records) {
      if (rec.type === 'attributes') {
        const t = rec.target as HTMLElement
        if (rec.attributeName && !rec.attributeName.startsWith('data-glass')) {
          // A watched attribute: the registry may match now.
          if (!items.has(t)) scan(t)
          continue
        }
        if (!t.matches?.(selector)) {
          detach(t)
          continue
        }
        const it = items.get(t)
        // The registry tagging an element that scan() just attached changes
        // nothing: only rebuild when over or shape really changed.
        if (it && it.over === overOf(t) && it.forceSliced === (t.getAttribute('data-glass-shape') === 'sliced')) continue
        if (it) detach(t)
        attach(t)
        continue
      }
      rec.addedNodes.forEach((n) => {
        if (n.nodeType === 1 && !(n as Element).classList.contains('lg-lens')) scan(n as Element)
      })
      rec.removedNodes.forEach((n) => {
        if (n.nodeType !== 1) return
        if (items.has(n as Element)) detach(n as Element)
        ;(n as Element).querySelectorAll?.('[data-lg-el]').forEach(detach)
      })
    }
  })
  // Theme switch: veil colours and tokens change.
  const themeMo = new MutationObserver(() => refresh())

  state = {
    mode,
    selector,
    registry: normaliseRegistry(BRAND_REGISTRY).concat(normaliseRegistry(opts.registry)),
    opts,
    probe,
    ro,
    io,
    mo,
    themeMo,
  }
  measureViewport()
  // Layout shifts move glass without resizing it: re-align on body resize.
  ro.observe(document.body)

  if (mode !== 'off') {
    // Only mirror walls and clamped slices need scroll work; Chromium with
    // whole lenses does nothing per frame (align() skips them).
    listen(document, 'scroll', onScroll, { capture: true, passive: true })
    listen(document, 'scroll', onScrollSample, { capture: true, passive: true })
    listen(
      window,
      'resize',
      () => {
        measureViewport()
        onScroll()
      },
      { passive: true },
    )
    // Entry animations (scale/translate) move glass without a resize.
    listen(document, 'animationend', onScroll, true)
    listen(document, 'transitionend', onScroll, true)
  }

  scan(document.body)
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-glass', 'data-glass-over', 'data-glass-shape', 'data-bq-glide', ...(opts.watch ?? [])] })
  themeMo.observe(html, { attributes: true, attributeFilter: ['data-theme'] })

  const mqT = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-transparency: reduce)') : null
  if (mqT && typeof mqT.addEventListener === 'function') {
    listen(mqT, 'change', () => {
      destroy()
      installLiquidGlass(opts)
    }, false)
  }
  return api
}

function refresh(el?: Element): void {
  if (!state) return
  const list = el ? [items.get(el)].filter((x): x is Item => !!x) : Array.from(items.values())
  for (const it of list) {
    it.dirty = true
    schedule(it)
  }
}

function destroy(): void {
  if (!state) return
  Array.from(items.keys()).forEach(detach)
  state.ro.disconnect()
  state.io.disconnect()
  state.mo.disconnect()
  state.themeMo.disconnect()
  for (const [t, type, fn, o] of listeners) t.removeEventListener(type, fn, o)
  listeners = []
  state.probe.remove()
  filters.forEach((f) => f.el.remove())
  filters.clear()
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
  pending.clear()
  document.documentElement.removeAttribute('data-lg')
  state = null
}
