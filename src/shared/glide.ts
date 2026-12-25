/**
 * Den valda fliken glider, som flikarna "Boka bord · Beställ mat · Catering ·
 * Kassa" på booqy.se: varje väljare där man väljer ett av flera får ett
 * sandfärgat spår och en espressofärgad pill (::before) som glider och
 * sträcker sig till det valda alternativet i stället för att hoppa.
 *
 * Sidorna ritar sina knappar som vanligt; det här mäter dem bara och sätter
 * data-glide och --glide-x/-y/-w/-h på behållaren (React rör aldrig de
 * attributen). En behållare blir en glidare när den har minst två val och
 * ett av dem är valt, så verktygsgrupper utan valt läge (ångra, zoom) och
 * ensamma av/på-knappar lämnas i fred. Stilen finns i booqy-look.css.
 */

/**
 * Väljarna; 'track' = sandspår som på booqy.se, 'bare' = bara pillen.
 * 'always' = blir en glidare direkt, även innan något är valt (snabbval).
 */
const GROUPS: [string, 'track' | 'bare', 'always'?][] = [
  // menyns kategorier (Meny och Beställ)
  ['.chip-rail', 'track'],
]

const ACTIVE = ".active, .on, .is-active, [aria-pressed='true'], [aria-selected='true'], [aria-checked='true']"

/** Det val pillen stod på senast, per väljare. */
const picked = new WeakMap<HTMLElement, HTMLElement>()

function place(bar: HTMLElement, kind: 'track' | 'bare', always?: 'always') {
  const items = Array.from(bar.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c.matches('button, a'))
  const on = items.find((c) => c.matches(ACTIVE))
  // en lägg till-knapp (+) i gruppen är en handling, inte ett val
  const options = items.filter((c) => !c.matches('.add'))
  if (!bar.dataset.glide) {
    if (options.length < 2 || (!on && !always)) return
    bar.dataset.glide = kind
  }
  if (!on || !on.getClientRects().length) {
    delete bar.dataset.glideOn
    return
  }
  // Layoutmåtten, inte getBoundingClientRect: tryckkänslan krymper knappen en
  // stund (scale), och då skulle pillen först sikta på den mindre knappen och
  // sedan rycka om. offsetLeft/-Top räknas från spårets kant och följer med
  // när spåret rullar, precis som pillen.
  // Tryckningen bara när valet byts: en ommätning (fönstret ändras, sidhuvudet
  // passas in, typsnittet byts) flyttar pillen utan att något tar fart.
  const prev = picked.get(bar)
  picked.set(bar, on)
  const moved = bar.dataset.glidePlaced !== undefined && prev !== undefined && prev !== on
  bar.style.setProperty('--glide-x', `${on.offsetLeft}px`)
  bar.style.setProperty('--glide-y', `${on.offsetTop}px`)
  bar.style.setProperty('--glide-w', `${on.offsetWidth}px`)
  bar.style.setProperty('--glide-h', `${on.offsetHeight}px`)
  if (moved) squash(bar)
  if (bar.dataset.glideOn === undefined) {
    // första gången landar pillen på plats utan att glida in från kanten
    bar.dataset.glideOn = ''
    requestAnimationFrame(() => {
      // Safari kan svara med måtten från innan spåret fick sin stil: mät igen när bilden är ritad.
      place(bar, kind, always)
      requestAnimationFrame(() => {
        bar.dataset.glidePlaced = ''
      })
    })
  }
}

/**
 * Medan pillen glider trycks den ihop lite på höjden (data-glide-moving,
 * booqy-look.css), som något som tar fart; släpps när den har kommit fram.
 */
const settle = new WeakMap<HTMLElement, number>()
function squash(bar: HTMLElement) {
  bar.dataset.glideMoving = ''
  window.clearTimeout(settle.get(bar))
  // transitionend på ::before kommer inte alltid (avbruten glidning); en
  // klocka som är lite längre än glidningen släpper alltid
  settle.set(bar, window.setTimeout(() => delete bar.dataset.glideMoving, 300))
  if (!bar.dataset.glideListen) {
    bar.dataset.glideListen = ''
    bar.addEventListener('transitionend', (e) => {
      if (e.pseudoElement === '::before' && e.propertyName === 'translate') {
        window.clearTimeout(settle.get(bar))
        delete bar.dataset.glideMoving
      }
    })
  }
}

let queued = false
function placeAll() {
  if (queued) return
  queued = true
  requestAnimationFrame(() => {
    queued = false
    for (const [selector, kind, always] of GROUPS) {
      document.querySelectorAll<HTMLElement>(selector).forEach((bar) => place(bar, kind, always))
    }
  })
}

let installed = false

/** Lyssnar en gång på sidan; varje väljare som dyker upp eller byter val placeras om. */
export function installGlide() {
  if (installed || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
  installed = true
  // characterData: översatt text (site-kit språk) ändrar knapparnas bredd.
  new MutationObserver(placeAll).observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'aria-pressed', 'aria-selected', 'aria-checked', 'aria-current'],
  })
  window.addEventListener('resize', placeAll)
  void document.fonts?.ready.then(placeAll)
  placeAll()
}
