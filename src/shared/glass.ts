import type { LiquidGlassOptions } from '@booqy/brand'

/**
 * Sajtens glasytor för @booqy/brand installLiquidGlass. Riktigt glas, aldrig
 * frostat: en lins böjer det skarpa rummet bakom vid den rundade kanten.
 *
 * over: 'content' = ytan ligger över innehåll som rullar (sidhuvudet,
 * menyer, kalendern). Chromium böjer innehållet; Safari och iPhone visar
 * klart tonat glas med ljus kant där (WebKit kan inte böja innehållet). Ytor
 * utan over ligger över rummet och får linsen även på iPhone.
 *
 * shape: 'sliced' = korten: linsen i 9 delar, så att kortet inte får något
 * eget backdrop-filter och fasta element inuti räknas från fönstret.
 *
 * Kvittopapper (som på booqy.se) är bara laddningen (.printing), biljetterna,
 * stämpeln, välkomstkupongen (.offer-ticket), bekräftelsen
 * (.booking-confirmation), det hållna bordet (.hold-banner), kontaktsidans öppettider
 * (.contact-hours) och dialogerna
 * (.opening-hours-modal-panel); de står inte här. Där glaset kostar för
 * mycket (html[data-lg='off'], mindre transparens) stänger motorn av linsen
 * och tonen i booqy-look.css står kvar.
 */
export const GLASS_REGISTRY: NonNullable<LiquidGlassOptions['registry']> = {
  panel: [
    '.home-hero',
    '.site .site-footer',
    '.bq-card__main',
    '.bq-card__stub',
    {
      selector: '.menu, .order-menu, .order-cart, .booking-step, .catering-details, .page-prose, .contact-card, .checkout, .catering-request > section',
      shape: 'sliced',
    },
  ],
  bar: { selector: '.site .site-header-inner, .mobile-drawer', over: 'content' },
  pop: ['.page > .order-hint', { selector: '.date-cal, .combo-pop, .cart-panel', over: 'content' }],
  control: { selector: "[data-glide='track']", over: 'content' },
}
