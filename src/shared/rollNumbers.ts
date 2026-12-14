/**
 * Siffror rullar när de ändras: antal personer, varukorgens summa och
 * beloppet i beställningsraden. Ett högre värde rullar upp, ett lägre ned
 * (data-roll="up" | "down", motion.css), 220 ms med ease-out. Med mindre
 * rörelse byts värdet direkt (motion.css stänger av animationen).
 *
 * React äger texten i de här elementen, så ingenting här ändrar den eller
 * flyttar dess textnoder (då skulle React tappa bort dem vid nästa
 * uppdatering). Vi läser bara texten och sätter ett data-attribut på
 * elementet, på samma sätt som glide.ts. Hela värdet rullar som en enhet.
 */

export const ROLL_SELECTOR = [
  '.party-stepper .combo-value',
  '.cart-total > :last-child',
  '.order-mobile-bar-total',
].join(', ')

/** Talet i en text ("2 personer" -> 2, "1 245,50 kr" -> 1245.5); null utan tal. */
export function readNumber(text: string): number | null {
  const m = /-?\d[\d\s ]*(?:[.,]\d+)?/.exec(text)
  if (!m) return null
  const n = Number(m[0].replace(/[\s ]/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

const last = new WeakMap<Element, number>()

/** Jämför med förra värdet och sätter riktningen; returnerar den (eller null om inget ändrats). */
export function roll(el: HTMLElement): 'up' | 'down' | null {
  const now = readNumber(el.textContent ?? '')
  if (now === null) return null
  const before = last.get(el)
  last.set(el, now)
  if (before === undefined || before === now) return null
  const dir = now > before ? 'up' : 'down'
  // Börja om även när förra rullningen inte hunnit klart, utan att tvinga
  // fram en layout: samma riktning spolar den pågående animationen till
  // början, en ny riktning byter animation (och startar den därmed).
  if (el.dataset.roll === dir) {
    el.getAnimations?.().forEach((a) => {
      if (/^roll-/.test((a as CSSAnimation).animationName ?? '')) {
        a.currentTime = 0
        a.play()
      }
    })
  } else {
    el.dataset.roll = dir
  }
  return dir
}

function affected(node: Node): HTMLElement[] {
  const el = node instanceof HTMLElement ? node : node.parentElement
  if (!el) return []
  const out = new Set<HTMLElement>()
  const own = el.closest<HTMLElement>(ROLL_SELECTOR)
  if (own) out.add(own)
  el.querySelectorAll<HTMLElement>(ROLL_SELECTOR).forEach((x) => out.add(x))
  return [...out]
}

let installed = false

export function installRollNumbers() {
  if (installed || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
  installed = true
  // första värdet läses in utan att rulla
  document.querySelectorAll<HTMLElement>(ROLL_SELECTOR).forEach((el) => roll(el))
  new MutationObserver((records) => {
    const nodes = new Set<Node>()
    for (const r of records) {
      nodes.add(r.target)
      r.addedNodes.forEach((n) => nodes.add(n))
    }
    const seen = new Set<HTMLElement>()
    nodes.forEach((n) => affected(n).forEach((el) => seen.add(el)))
    seen.forEach((el) => roll(el))
  }).observe(document.body, { childList: true, characterData: true, subtree: true })
  document.addEventListener('animationend', (e) => {
    const el = e.target
    if (el instanceof HTMLElement && el.dataset.roll && /^roll-/.test(e.animationName)) delete el.dataset.roll
  })
}
