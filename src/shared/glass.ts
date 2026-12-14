import type { LiquidGlassOptions } from '@booqy/brand'

/**
 * Sajtens glasytor för @booqy/brand installLiquidGlass. Riktigt glas, aldrig
 * frostat: en lins böjer det skarpa rummet bakom vid den rundade kanten.
 *
 * over: 'content' = ytan ligger över innehåll som rullar (sidhuvudet,
 * menyer, kalendern). Chromium böjer innehållet; Safari och iPhone visar
 * klart tonat glas med färgkant där (WebKit kan inte böja innehållet). Ytor
 * utan over ligger över rummet och får linsen även på iPhone.
 *
 * shape: 'sliced' = korten: linsen i 9 delar, så att kortet inte får något
 * eget backdrop-filter och fasta element inuti räknas från fönstret.
 *
 * Kvittopapper (som på booqy.se) är bara laddningen (.printing), biljetterna
 * och stämpeln; de står inte här. Öppettidsdialogen och rättens dialog
 * (.opening-hours-modal-panel) är också kvittopapper. Där glaset kostar för
 * mycket (html[data-lg='off'], mindre transparens) stänger motorn av linsen
 * och tonen i booqy-look.css står kvar.
 */
export const GLASS_REGISTRY: NonNullable<LiquidGlassOptions['registry']> = {
  panel: [
    '.home-hero',
    '.site .site-footer',
    // Kupongen ligger fast i hörnet över sidan som rullar, inte över rummet.
    { selector: '.offer-ticket', over: 'content' },
    '.bq-card__main',
    '.bq-card__stub',
    {
      selector: '.menu, .order-menu, .order-cart, .booking-step, .booking-confirmation, .catering-details, .page-prose, .contact-form, .checkout, .catering-request > section',
      shape: 'sliced',
    },
  ],
  bar: { selector: '.site .site-header-inner, .hold-banner, .mobile-drawer', over: 'content' },
  pop: ['.page > .order-hint', { selector: '.date-cal, .combo-pop, .cart-panel', over: 'content' }],
  control: { selector: "[data-glide='track']", over: 'content' },
}
