import { afterEach, describe, expect, it } from 'vitest'
import {
  BRAND_REGISTRY,
  bucket,
  chooseShape,
  createLensFilter,
  fillPieceMap,
  fillWholeMap,
  installLiquidGlass,
  lensParams,
  modeFor,
  pieceMapSize,
  withAlpha,
} from './effects/liquidGlass'

const px = (d: number[], cw: number, x: number, y: number) => d.slice((y * cw + x) * 4, (y * cw + x) * 4 + 4)

describe('liquid glass maps', () => {
  const W = 200
  const H = 120
  const d: number[] = new Array(W * H * 4).fill(0)
  fillWholeMap(d, W, H, 1, W, H, 24, 30)

  it('leaves the centre undistorted with full veil weight', () => {
    expect(px(d, W, 100, 60)).toEqual([128, 128, 255, 255])
  })

  it('bends inward at every rim (sampling never leaves the element)', () => {
    // left rim: R above 128 = sample to the right (inward)
    expect(px(d, W, 1, 60)[0]).toBeGreaterThan(200)
    expect(px(d, W, 1, 60)[1]).toBe(128)
    // right rim: R below 128
    expect(px(d, W, W - 2, 60)[0]).toBeLessThan(56)
    // top rim: G above 128; bottom rim: G below 128
    expect(px(d, W, 100, 1)[1]).toBeGreaterThan(200)
    expect(px(d, W, 100, H - 2)[1]).toBeLessThan(56)
    // the veil weight is low at the rim
    expect(px(d, W, 1, 60)[2]).toBeLessThan(40)
  })

  it('marks outside the rounded corner with B = 0', () => {
    expect(px(d, W, 0, 0)[2]).toBe(0)
    expect(px(d, W, 0, 0)[3]).toBe(255)
  })

  it('builds size-independent piece maps (corners K x K, edges 2 x K)', () => {
    expect(pieceMapSize('tl', 40, 1)).toEqual({ cw: 40, ch: 40 })
    expect(pieceMapSize('t', 40, 2)).toEqual({ cw: 2, ch: 80 })
    expect(pieceMapSize('l', 40, 1)).toEqual({ cw: 40, ch: 2 })
  })

  it('fades the sideways bend of corners at the seam in mirror mode', () => {
    const K = 40
    const { cw, ch } = pieceMapSize('tl', K, 1)
    const plain: number[] = new Array(cw * ch * 4).fill(0)
    const faded: number[] = new Array(cw * ch * 4).fill(0)
    fillPieceMap(plain, 'tl', K, 1, 24, 30, false)
    fillPieceMap(faded, 'tl', K, 1, 24, 30, true)
    // bottom row of the top-left corner touches the clear side strip
    expect(px(plain, cw, 1, ch - 1)[0]).toBeGreaterThan(150)
    expect(px(faded, cw, 1, ch - 1)[0]).toBeCloseTo(128, 0)
    // the vertical bend stays
    expect(px(faded, cw, 20, 1)[1]).toBe(px(plain, cw, 20, 1)[1])
  })
})

describe('liquid glass sizing', () => {
  it('buckets sizes in ~2 % steps', () => {
    expect(bucket(100)).toBe(100)
    expect(bucket(1003)).toBe(bucket(1001))
    expect(Math.abs(bucket(1000) - 1000)).toBeLessThanOrEqual(10)
  })

  it('caps bezel and refraction so sampling never folds back', () => {
    const p = lensParams(60, 40, { radius: 999, bezel: 44, refract: 30, sat: 1, veil: '#fff', veilCenter: 0.5, veilRim: 0.1 })
    expect(p.r).toBe(20)
    expect(p.bezel).toBe(15) // 0.38 x 40
    expect(p.refract).toBeCloseTo(15 * 0.42)
  })

  it('slices big and tall surfaces, keeps small and scrolling ones whole', () => {
    const base = { K: 44, viewportH: 800, scroller: false, forceSliced: false }
    expect(chooseShape({ ...base, w: 400, h: 300 })).toBe('whole')
    expect(chooseShape({ ...base, w: 1100, h: 2000 })).toBe('sliced')
    expect(chooseShape({ ...base, w: 400, h: 760 })).toBe('sliced')
    expect(chooseShape({ ...base, w: 400, h: 2000, scroller: true })).toBe('whole')
    expect(chooseShape({ ...base, w: 400, h: 300, forceSliced: true })).toBe('sliced')
    expect(chooseShape({ ...base, w: 60, h: 40, forceSliced: true })).toBe('whole')
  })
})

describe('liquid glass filter graph', () => {
  it('is a bounding-box filter with three displacement passes and no blur', () => {
    const f = createLensFilter('lg-x', 'data:image/png;base64,', 12, 0.14, { sat: 1.25, veil: '#fdfaf6', veilCenter: 0.6, veilRim: 0.16 })
    expect(f.getAttribute('filterUnits')).toBe('objectBoundingBox')
    expect(f.getAttribute('primitiveUnits')).toBe('userSpaceOnUse')
    expect(f.getAttribute('color-interpolation-filters')).toBe('sRGB')
    expect(createLensFilter('lg-z', '', 12, 0.14, { sat: 1, veil: '#000', veilCenter: 0.5, veilRim: 0 }, 'linearRGB').getAttribute('color-interpolation-filters')).toBe('linearRGB')
    const img = f.querySelector('feImage')!
    for (const a of ['x', 'y', 'width', 'height']) expect(img.hasAttribute(a)).toBe(false)
    const passes = f.querySelectorAll('feDisplacementMap')
    expect(passes).toHaveLength(3)
    // R a little weaker and B a little stronger than G: the RGB fringe
    const scales = Array.from(passes, (p) => Number(p.getAttribute('scale')))
    expect(scales[0]).toBeLessThan(scales[1])
    expect(scales[2]).toBeGreaterThan(scales[1])
    expect(scales[1]).toBe(24)
    expect(f.querySelector('feFuncA')!.getAttribute('type')).toBe('discrete')
    expect(f.innerHTML.toLowerCase()).not.toContain('gaussian')
    expect(f.children).toHaveLength(18)
  })

  it('uses one pass without chroma', () => {
    const f = createLensFilter('lg-y', '', 8, 0, { sat: 1, veil: '#000', veilCenter: 0.5, veilRim: 0 })
    expect(f.querySelectorAll('feDisplacementMap')).toHaveLength(1)
  })

  it('uses one pass when the R/B difference is under half a pixel (coloured dots otherwise)', () => {
    const f = createLensFilter('lg-w', '', 20, 0.02, { sat: 1, veil: '#000', veilCenter: 0.5, veilRim: 0 })
    expect(f.querySelectorAll('feDisplacementMap')).toHaveLength(1)
  })
})

describe('liquid glass mode', () => {
  it.each([
    ['Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36', 'backdrop'],
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0', 'backdrop'],
    ['Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130.0 Electron/33.0 Safari/537.36', 'backdrop'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/131.0 Mobile/15E148 Safari/604.1', 'mirror'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', 'mirror'],
    ['Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 'mirror'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'mirror'],
  ])('%s -> %s', (ua, mode) => {
    expect(modeFor(ua)).toBe(mode)
  })

  it('is off with reduced transparency', () => {
    expect(modeFor('Chrome/131', true)).toBe('off')
  })
})

describe('withAlpha', () => {
  it('turns hex and rgb() into rgba() times alpha', () => {
    expect(withAlpha('#fdfaf6', 0.5)).toBe('rgba(253,250,246,0.5)')
    expect(withAlpha('#fff', 0.25)).toBe('rgba(255,255,255,0.25)')
    expect(withAlpha('rgb(26, 18, 14)', 0.6)).toBe('rgba(26,18,14,0.6)')
    expect(withAlpha('rgba(26, 18, 14, 0.5)', 0.5)).toBe('rgba(26,18,14,0.25)')
  })
})

describe('installLiquidGlass', () => {
  // jsdom has no layout observers: inert stand-ins are enough for tagging.
  class Inert {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  }
  const g = globalThis as Record<string, unknown>
  g.ResizeObserver ??= Inert
  g.IntersectionObserver ??= Inert
  afterEach(() => {
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-lg-force')
  })

  it('tags the brand classes and registry selectors and marks the mode', () => {
    document.documentElement.setAttribute('data-lg-force', 'off')
    document.body.innerHTML = '<div class="bq-glass"></div><nav class="topbar"></nav>'
    const glass = installLiquidGlass({ registry: { bar: { selector: '.topbar', over: 'content' } } })
    expect(glass.mode).toBe('off')
    expect(document.documentElement.getAttribute('data-lg')).toBe('off')
    expect(document.querySelector('.bq-glass')!.getAttribute('data-glass')).toBe('panel')
    const bar = document.querySelector('.topbar')!
    expect(bar.getAttribute('data-glass')).toBe('bar')
    expect(bar.getAttribute('data-glass-over')).toBe('content')
    expect(bar.getAttribute('data-lg-el')).toBe('off')
    expect(glass.stats().elements).toBe(2)
    glass.destroy()
    expect(document.documentElement.hasAttribute('data-lg')).toBe(false)
  })

  it('tags an element when a watched attribute arrives later', async () => {
    document.documentElement.setAttribute('data-lg-force', 'off')
    document.body.innerHTML = '<div class="rail"></div>'
    const glass = installLiquidGlass({ watch: ['data-glide'], registry: { control: { selector: "[data-glide='track']", over: 'content' } } })
    const rail = document.querySelector('.rail')!
    expect(rail.hasAttribute('data-glass')).toBe(false)
    rail.setAttribute('data-glide', 'track')
    await new Promise((r) => setTimeout(r, 0))
    expect(rail.getAttribute('data-glass')).toBe('control')
    expect(rail.getAttribute('data-lg-over')).toBe('content')
    glass.destroy()
  })

  it('registers the brand tab track as a control over content', () => {
    expect(BRAND_REGISTRY.control).toEqual({ selector: ".bq-bar--tab[data-bq-glide='track']", over: 'content' })
  })
})
