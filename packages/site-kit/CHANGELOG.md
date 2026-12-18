# Changelog

All notable changes to `@booqy/site-kit`. Semver: removing or renaming
anything exported from `index.ts`, `testing.ts` or `styles.css` (including a
CSS variable or class name a site styles) is a major version.

## Unreleased

- Catering offers are accepted with BankID only (via Booqy): the "Godkänn utan BankID" button, its form,
  `acceptOffer`, `AcceptInput`, `canAccept` and `allowSimpleAcceptance` are gone. Offers already
  accepted without BankID still show "Godkänd av" and their signed copy. The sign text says
  "Du signerar med BankID via Booqy".
- `DishSheet` closes with an exit instead of vanishing: new optional `open` prop (default true). Closed,
  the sheet stays as an `inert` `.dish-sheet-root.opening-hours-modal-root--closing` for 200 ms
  (ease-in) and is then removed; on phones it slides down (`dish-sheet-down`, the mirror of
  `dish-sheet-up`), on wider screens it fades with its backdrop. Focus goes back to the opener when
  the exit starts, reduced motion closes at once, and reopening during the exit keeps the sheet
  still (`--resumed`). `Menu` and the catering page keep the last dish while the sheet leaves.

## 0.11.0 (2026-12-14)

- New export `todayHours(hours, specialDays, timeZone, now)`:
  today's opening hours in the location's time zone, with the same rules as
  `openStatus` (special days, fully booked days follow the schedule,
  yesterday's overnight hours first as `00:00-02:00`). `openStatus` now uses
  the same helpers.
- The opening hours dialog and the welcome offer card close with a short
  exit instead of vanishing: the dialog's receipt lifts and fades together
  with its backdrop (180 ms, ease-in, `.opening-hours-modal-root--closing`),
  the card sinks and fades (200 ms, `.offer-card--closing`, also when it
  turns into the tab after a page change). While leaving they are `inert`
  and take no taps; they are removed when the animation ends, at the latest
  after 320 ms. The exit rules are `!important`, so a site's own entry
  `animation` on the panel, the backdrop or the card (or `animation: none`
  on a folded card) no longer stops the exit. A site that wants its own exit
  writes it with `!important` and a more specific selector, for example
  `.opening-hours-modal-root--closing .opening-hours-modal-panel.my-panel`
  or `.offer-card.offer-card--closing`; a site rule that ends no animation
  leaves the element still until the 320 ms fallback. Reopening during the
  exit keeps them open where they are, without replaying the entry
  (`.opening-hours-modal-root--resumed`, `.offer-card--resumed`), focus
  returns to the opener at once, and with `prefers-reduced-motion: reduce`
  they close at once. `DishSheet` is unchanged (its parents unmount it, so
  an exit needs a new prop; later).

## Before 0.11.0

Shipped in the standalone site-kit 0.10.0 and earlier (its CHANGELOG has
the versions); kept here as the workspace history.

- (site-kit 0.10.0) Catering BankID follows the API's signing rules: a sign answer
  `{status: 'complete', request}` (the guest's earlier order was signed in
  the app and is recorded now) shows the signed offer at once; 409
  `signing_in_progress` (another tab started an order at the same moment)
  keeps polling that order instead of showing an error;
  `signing_invalidParameters` says it is Booqy's fault and gives the
  restaurant's phone. New exports `isSigningInProgress`,
  `isRetryablePollError`; `GuestRequest.signingOpen`.
- (site-kit 0.10.0) The offer page picks up an open BankID order on load when the server
  says `signingOpen` (the tab's `sessionStorage` entry stays as a
  fallback), and asks at once when the tab becomes visible again. After
  Avbryt the tab remembers it, so `signingOpen` does not bring the box back.
- (site-kit 0.10.0) A status poll that fails on the network, with 5xx or 429 is retried after
  1, 2, 4, 8, 8 ... seconds; another 4xx stops at once, and after about
  30 s (`POLL_GIVE_UP_MS`) the page shows the error.
- (site-kit 0.10.0) Catering BankID: the QR code still changes every second, but every other
  status question asks only for a new QR code (`/sign/status?qr=1`), so
  BankID collect runs every two seconds as BankID requires. `signingStatus`
  takes an optional `qrOnly`; an API without the flag answers as before.
- The QR code and the "Öppna BankID på den här enheten" link are shown only
  while the order waits for the app (`outstandingTransaction`, `noClient`),
  not after the app has picked it up.
- `bankIdMessage('startFailed', false)` (QR code not scanned in time) now
  says "Misslyckades att läsa av QR-koden. ..." (BankID RFA17B); on the
  same device it keeps the "install the app" text (RFA17A). New case
  `cancelled` (BankID RFA3): "Åtgärden avbröts. Försök igen.".
- A started BankID signing is kept in the tab (`sessionStorage`
  `catering-bankid:{förfrågan}`, listed in the storage registry) for 3.5
  minutes: reloading the offer page picks the signing up again instead of
  losing a signature made in the app.
- Catering offer page: an error that comes after the page has loaded
  (signing, the accept form, payment, offer changed) scrolls into view and
  gets focus (`tabIndex=-1`), so a guest at the sign button sees it.
- `bankIdMessage(hintCode, sameDevice, status?, launched?)`: every BankID
  hintCode uses BankID's recommended user message word for word (new
  export `BANKID_RFA`): `processing` RFA21, `userFace` RFA24, `userStepUp`
  RFA25, `userSign` RFA9, `started` RFA15, `expiredTransaction` RFA8,
  `certificateErr` RFA16, `startFailed` RFA17A/RFA17B, `userCancel` RFA6,
  the failed identity codes RFA26-30. An unknown code is RFA21 while
  pending and RFA22 when failed, never "Signera med BankID.".
  `outstandingTransaction` is RFA13 once the guest has opened the app.
- Phones: the page no longer navigates to app.bankid.com by itself after
  Signera (iOS does not hand a script navigation to the app). "Öppna BankID"
  is the main button, a real tap. New export `bankIdAppLink`: iOS sets
  `redirect` back to the browser (Chrome `googlechrome://`, Firefox
  `firefox://`, otherwise the offer page with `?signering=klar`), Android
  and computers keep `redirect=null`.
- Phones get "BankID på en annan enhet", which shows the QR code.
- The BankID box has "Avbryt": it stops asking BankID and brings back the
  offer actions (Godkänn utan BankID, Be om ändringar, Avböj).
- (site-kit 0.9.1) The special day with `closedIntervals` now means fully booked for online
  guests, not closed. `dayMessage` says "Fullbokat 17:00-20:00 den dagen
  (note)." ("Fullbokat den dagen." when the whole day is taken),
  `specialDayRows` lists "Fullbokat 17:00-20:00" or "Fullbokat", the date
  tile of a fully taken day reads "Fullbokat", and `openStatus` follows the
  weekly hours on such a day: the restaurant is open.
- Booking and change booking: fully booked times (API `closedTimes`,
  including the starts whose table time would run into the period) are shown
  among the others, red with diagonal stripes, labelled "fullbokat", and
  cannot be chosen. New class `filter-pill--closed`; `TimePills` takes
  `closed`.
- Welcome offer card: the send button is darkened until the email address is
  valid and the consent box is ticked. Pressing it before that highlights
  what is missing, says it in words and moves focus there; nothing is sent.
- Special day "Stängt vissa tider": public special days and the availability
  `day` may carry `closedIntervals` (the closed periods; with kind `hours`
  `intervals` is what stays open). `dayMessage` then says "Vi har stängt
  17:00-22:00 den dagen.", `specialDayRows` lists "Stängt 17:00-22:00" (kind
  `closed` stays "Stängt"), and `openStatus` also cuts hours running past
  midnight by the closed periods. Sites on 0.8.2 get the
  right open intervals and booking times, but their "Öppet till" still shows
  the weekly closing time when the next day's closed periods end an evening
  early: adopt 0.9.0 to fix that.
- Menu availability (site-kit 0.9.0): public dishes carry `availability` (the same shape as
  `businessHours`, the dish's own hours or else its category's; null =
  always) and `availableNow` (restaurant local time). New
  `availabilityLabels` prints it ("Mån-Fre 11:00-14:30").
- `getPublicMenuWithCategories(locationId, { includeUnavailable })` and
  `useMenuList({ includeUnavailable })` also return active dishes outside
  their hours right now (`availableNow: false`): show them, never let them be
  ordered. Without the option `items` is unchanged: only what can be ordered
  now. The order flow never adds such a dish.
- Categories carry `description` and `availability`; `<Menu />` shows both
  under the category heading (new classes `menu-section-note` and
  `menu-section-hours`). The description and hours are translated with the
  menu.
- `<Menu />` (read only) now lists all active dishes, also outside their hours,
  so a category and its text never vanish between servings. A dish whose hours
  differ from its category's shows them under the dish.
- Catering requests built on the regular menu list all active dishes, also
  those outside today's hours.

- Flat buttons (site-kit 0.8.2, owner 2026-11-30): no glow, soft shadow or hover lift under any button; focus rings unchanged. Guard test `noButtonGlow.test.ts`.

- Catering v2 (site-kit 0.8.0): no per-dish prices anywhere in catering,
  three totals, Leverans (date and time) and the offer's three dates, the
  optional percent split, cleaning fee per bleck, the customer signs first
  (`customer_signed`). See site-kit 0.8.0 for the details.

- Real glass (site-kit 0.7.2) instead of frosted glass (owner 2026-11-29: no CSS blur
  anywhere). New export `installLiquidGlass` (from the brand engine, with
  `GlassVariant`, `GlassRegistryEntry`, `LiquidGlass`, `LiquidGlassOptions`):
  a site calls it once and every `[data-glass]` surface, or registry match,
  bends the sharp backdrop at its rounded bezel with RGB fringes and a
  specular rim (Chromium: the real backdrop; Safari and iPhone: a copy of the
  site's `--wallpaper`; glass over scrolling content is clear tinted glass
  there). Reduced transparency gives solid surfaces.
- The date calendar (`DateInput`) and the dropdown list (`Select`) carry
  `data-glass="pop"` over content (the phone sheet also `data-glass-on="scrim"`);
  without the engine they keep their own surface (the default rule has zero
  specificity).
- Skeleton blocks are flat glass pills (tint and rim), no blur. Vendored brand:
  `installGlassFilter`, `#booqy-glass` and `.glass-refract` are gone,
  `liquid-glass.css` is part of `styles.css`. A guard test fails on any blur
  filter, blur class or Gaussian primitive in the package.
- The booking steps (`BokaBordPage`, `ChangeBooking`) are a `div.booking-step`
  (`role="group"`, named by an `h2.booking-step-title`) with an inner
  `fieldset.booking-step-fields` (`display: contents`) that only carries
  `disabled`; the old `fieldset.booking-step > legend` put the lens under the
  legend in Safari. A site that styled `.booking-step legend` or
  `.booking-step:disabled` targets `.booking-step-title` and
  `.booking-step[data-disabled]` now.
- The published `.d.ts` re-export the glass types from `./glass` (the vendored
  engine), not from the unpublished `@booqy/brand`; the build fails if a
  declaration still names `@booqy/brand`.
- The pointer is always the regular arrow: one `cursor: default !important` rule
  last in `styles.css`, every other `cursor` declaration removed (site-kit 0.7.1).
- Dish popup (`DishSheet`, new export) on the menu and on catering: photo or
  letter plate, name, description, allergens, diet and price; catering
  dishes show their photo (`imageKey`, `imageFocus`) and keep their own
  price and the Portioner or Gäster field (site-kit 0.7.0).
- Ändra bokning review fixes: confirm errors after the card step use the
  change texts (no dead card form, no second SetupIntent confirm), a still
  held pick is let go on changed_retry, bookings above the online maximum
  are changed by the restaurant, party or day changes keep the time and
  table while they fit, bfcache return shows the picker, "1 person".
- Ändra bokning on the manage page (site-kit 0.6.3): the guest changes party
  size, day, time or table with the Boka bord picker, the pick is held for 15
  minutes with the countdown, before and after and the new card guarantee
  fees are shown, a new party that needs a card gets the card step first,
  and Behåll bokningen lets the pick go. `bookingApi` change routes,
  `GuaranteeStep` `mode="change"`, `testing.guestChangeFake()`.
- Table picker (step 3, 2D and 3D): tables that can be booked for the party
  are warm and light and breathe slowly (2.4 s, all in step); tables of the
  wrong size are dimmed and their title and tap say "För litet bord för 6" /
  "För stort bord för 2"; booked is muted red; the chosen table is filled and
  lifts. The legend matches. Picking a table (on the plan or its button) pops
  it, sends a ring out from it and lights its button for 0.5 s; then the page
  glides (about 0.6 s, eased) to Bekräfta bord and focus moves there. After
  the hold the page glides to the steps and focus moves to "Dina uppgifter".
  No animation with reduced motion. New colour tokens `--seat-free-hi`,
  `--seat-glow`, `--seat-ring`, `--seat-free-ink` (dark text on the light tables) (with the existing `--seat-*`); the state
  rules live in `styles/table-picker.css`. Tables carry `data-table-id`.
- Card guarantee for a booking made by phone: `ManageBookingPage` shows the
  booking flow's card step (`GuaranteeStep`) while the booking is `pending`
  with `setup` in the guest view, comes back there from Stripe, confirms with
  the manage token and shows the saved guarantee. Hold time from
  `setup.expiresAt`. Card form not available while the hold runs
  (`setupUnavailable`): try again, not a new booking. A failed 3-D Secure
  redirect shows the bank error at the card form. `NOTHING_CHARGED` is
  "0 kr dras nu.". Same as site-kit 0.4.0.
- **Breaking:** the site builder is removed from Booqy. Gone:
  `sitePages.forhandsvisning`, `sitePages.builderPage`, the type
  `SiteBuilderState`, `SiteConfig.tenant.site`, and `"siteBuilder"` in
  `FEATURE_KEYS` and `SITE_CONFIG_FEATURES` (the generated contract).
  `SiteProvider` now always sets `document.title` to the restaurant's name.
- `Select`: a dropdown in the site's look instead of the system menu
  (ARIA select-only combobox, list in a portal, a sheet from the bottom on
  phones). Every dropdown in the kit uses it (`CategoryNav`, party size in
  `BookingFlow`, the waitlist); the `.party-stepper select`,
  `.booking-field select` rules now style `.combo`.
- The restaurant's own menu categories: `getPublicMenuWithCategories()`,
  `useMenuList().categories`, `groupByCategory(items, categories)` (groups
  carry a `label`; unknown categories last under Övrigt) and an optional
  `categories` prop on `CategoryNav`. `MenuCategory` is now a string;
  `CATEGORY_ORDER`/`CATEGORY_LABEL` stay as the four defaults.
- Allergens (`PublicMenuItem.allergens`, `allergenText()`) shown on `Menu`
  and the order page; option groups (`PublicMenuItem.options`) picked in a
  dialog when ordering, sent as `options` per line (the server prices them).
- `imageKey` may be null (a dish without photo shows the empty plate).
- Phone numbers: a Swedish mobile number typed without the 0 ("70 174 06 05")
  becomes +46701740605 in `PhoneInput`/`toE164` and is accepted by
  `normalizePhone`, which now lives in `shared/phone` and also refuses
  Swedish numbers of the wrong length (same rules as the server). New
  `formatPhoneNational` ("070-174 06 05"), `phoneHref` ("tel:+46701740605")
  and `PhoneLink`; the guest pages (also the privacy policy contact) show
  restaurant numbers that way. 010 and 020 numbers get a 2-digit prefix,
  and only the mobile series (070, 072, 073, 076, 079) are split as 07x, so
  "+46771123456" shows as "0771-12 34 56".
- `PublicMenuItem.imageFocus` (the dish photo's focal point, set in admin)
  and `menuImagePosition()`; `Menu` and the order pages crop dish photos
  at that point (`Plate` takes a `position`). Missing = the centre.

## 0.1.0 (2026-10-27)

First version, extracted from `customer-front-end` with no visible change to
the site.

- API client (`apiGet`/`apiPost`/`apiDelete`, retries, `ApiError`) and tenant
  resolution (`SiteProvider`, `useSite`, `siteQuery`, `getSiteConfig`).
- Settings through `configureSiteKit` (API URL, dev tenant slug, menu image
  CDN, payment font files) instead of `import.meta.env`.
- Flows: `Menu`, `BookingFlow`, `ManageBooking`, `OrderFlow` (cart and
  checkout with Stripe Elements), `OrderStatus`, `CateringFlow`,
  `CateringRequest`, `OfferCard`.
- Building blocks: `OpeningHoursModal`, `AddToCalendar`, `DateInput`,
  `PhoneInput`, `FlowSteps`, `ThemeToggle`, `PaymentTicket`, floor plans.
- GDPR and legal: `GuestDataNotice`, `MarketingConsent`, `PrivacyPolicy`,
  `CookiePolicy`, `BookingTermsPage`, `STORAGE_REGISTRY`.
- Hooks for custom designs: `useSite`, `useLocationInfo`, `useMenuList`,
  `useStickyCart`, `useTheme`; API clients as namespaces (`bookingApi`,
  `orderApi`, `cateringApi`, `menuApi`, `offerApi`, `layoutApi`).
- Analytics: `trackPage`, `trackOfferView`, attribution.
- `styles.css`: the components' default look (Booqy's bongrail), driven by
  CSS variables in `theme.css` with light and dark mode.
- `@booqy/site-kit/testing`: `WithSite`, `siteConfig`, `json` for site tests.
