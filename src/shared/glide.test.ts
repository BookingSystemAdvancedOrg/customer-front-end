import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { installGlide } from './glide'

const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))

beforeAll(() => {
  // jsdom lägger inte ut något: knapparna får en ruta så att de räknas som synliga
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList)
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('glide pill squash', () => {
  it('squashes only when the chosen item changes, not when the bar is measured again', async () => {
    installGlide()
    document.body.innerHTML = '<div class="chip-rail"><button class="active">Förrätter</button><button>Varmrätter</button></div>'
    const bar = document.querySelector<HTMLElement>('.chip-rail')!
    await frames()
    expect(bar.dataset.glide).toBe('track')
    expect(bar.dataset.glidePlaced).toBe('')
    expect(bar.dataset.glideMoving).toBeUndefined()

    // ommätning utan nytt val (fönstret ändras, typsnittet byts)
    window.dispatchEvent(new Event('resize'))
    await frames()
    expect(bar.dataset.glideMoving).toBeUndefined()

    const [a, b] = bar.querySelectorAll('button')
    a.classList.remove('active')
    b.classList.add('active')
    await frames()
    expect(bar.dataset.glideMoving).toBe('')
  })
})

describe('glide pill position', () => {
  it('measures again after the first paint, so a stale first answer (Safari) does not stay', async () => {
    let reads = 0 // första svaret är var knappen låg innan spåret fick sin egen stil
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(() => (reads++ ? 3 : 38))
    installGlide()
    document.body.innerHTML = '<div class="chip-rail"><button class="active">Förrätter</button><button>Varmrätter</button></div>'
    const bar = document.querySelector<HTMLElement>('.chip-rail')!
    await vi.waitFor(() => expect(bar.dataset.glidePlaced).toBe(''))
    expect(bar.style.getPropertyValue('--glide-x')).toBe('3px')
    expect(bar.dataset.glideMoving).toBeUndefined()
  })
})
