# Changelog

All notable changes to `@booqy/site-kit`. Semver: removing or renaming
anything exported from `index.ts`, `testing.ts` or `styles.css` (including a
CSS variable or class name a site styles) is a major version.

## 0.17.0 (unreleased)

- Queue: the SMS link (`/ko#<token>`) works also when the restaurant takes no sign-ups from the website. A site must
  register the `/ko` route whenever the plan has the queue (`features.waitlist`), not only with `publicJoin`.
- Queue: a guest who has been offered a table can leave the queue. After leaving (or once seated, booked or expired)
  the guest can join again, at the restaurant the link belongs to.
- Queue: a link whose place is gone says so, and "Boka bord" is shown only when the restaurant has table booking.
- The empty events page links to `/boka-bord` (it was `/boka`), and only when the restaurant has table booking.
- Opening hours today: closing at 00:00 no longer adds an "Öppet 00:00-00:00" row to the next day.
- Events: a guest who reloads while holding the last tickets no longer sees "Slutsålt" for their own seats, on the event and in the list. Only the guest's own browser tab knows about the hold.
- Events: a new choice that is refused (sold out) leaves the seats the guest already holds. Needs the application release of the same round; an older API frees them first, as before.
- The event list shows "+2 datum" once the API sends `moreDates`.
- Bookings past midnight: a booking that ends at midnight reads 22:00-00:00, not 22:00-23:59, when picking a table,
  paying, on the confirmation and on the booking page. Times that end after midnight (23:30-01:30) come from the API
  and need no change on the site.
- Checkout: one step, "Dina uppgifter" (name, mobile, e-mail, the time and the terms, with wishes and gift card folded),
  then payment. It was three steps ("Vem är du?", "Kvitto och önskemål", "Godkänn och betala"): a site's own browser test
  that walks through them needs updating. The gift card field keeps its place in the page (`.checkout-form .order-fields`).
- Ordering page: it notices by itself when ordering opens, pauses or closes and when a pickup time runs out (when the tab is
  shown again and once a minute while it is visible, never during payment). The cart, the typed text and the focus stay.
- A pickup time that the server refuses is changed on the same step, not back in the cart. A changed time is said until the
  guest chooses, and a dish not served at the new time stays in the cart with a text instead of leaving the order.
- A refused gift card code is said under the field.
- Order status: an order that is refunded without being cancelled says how much went back and where (gift card, card or
  Swish), with the words of the e-mail (`GuestOrder.refundedOre`). A refund the restaurant has paid by hand says so
  (`refundHandled`).
- Ordering: the owner can limit the orders per pickup time. Full times are not offered; when as soon as possible is full
  the page offers the first free time, and says "Alla tider är fulla idag." when there is none (`OrderingState.reason: full`).
  A guest who goes back from payment or reloads keeps the time that their own unpaid order holds.
- Ordering: the SMS and e-mails about an order are in English for a guest who reads the site in another language
  than Swedish (the order was always sent as `sv`).
- Order status: opening an earlier paid order no longer empties a new cart in the same tab.
- Card guarantee: when Stripe cannot be loaded the step says so, with "Försök igen" that keeps the held table. It
  showed the loader until the hold ran out. A form that is slow to load says so after 20 seconds.
- Book a table: a guest who leaves the site and comes back with the Back button is asked to confirm the table again,
  with the typed details kept. The hold was already released while the countdown went on. The times are no longer
  fetched while a table is held, so the guest's own table is not swapped for another one.

An older backend sends none of the new fields and everything is as before.

## 0.16.0 (unreleased)

- Order status: an order partly paid with a gift card shows what the gift card and the card paid, and a cancelled one says what goes back to each (`GuestOrder.giftCard`; an API without it keeps the old text).
- A guest who comes back from Klarna or the bank with the browser's Back button is told that nothing was charged, on orders, gift cards and tickets, only after Stripe or the API has confirmed it. The cart stays; a gift card or ticket payment opens again (tickets while the seats are held).
- Book a table: with no free times, the queue is offered only for today, while the restaurant is open or still opens.
- After a paid Klarna or bank redirect, the next visit in the tab does not ask about that payment again.
- `/ko` says that the restaurant is closed and when it opens, instead of that every table is taken. Closed for the day (or longer): a link to book instead of the queue.
- The gift card, balance, queue and event pages use the site's own colours, corners and fonts: the `--bq-*` tokens follow `--accent`, `--surface`, `--r-*` and `--font`.
- At least 44 px to tap on phones: dish names, gift card amounts, catering portions.
- Table plan: a table's accessible name contains the text written on it (2D and 3D).
- Book a table on a computer: the plan panel always fits the window with its legend, and its top no longer slides under the header after a time is chosen.
- The chosen menu category and the 2D/3D choice are clear in dark mode.
- A Swedish meta description per page. A site's own description still wins.

## 0.15.1 (unreleased)

- Event tickets and gift cards: the payment step starts at its heading (what is bought, how long the seats are held).
  It could end up under the site header when Stripe's form had loaded. `PaymentIntentForm` takes an optional `topRef`.
- After paying on the gift card, ticket or order status page, the page shows the answer from its heading. It stayed
  scrolled to the pay button, with "Tack för köpet!" or the order number above the screen.

## 0.15.0 (unreleased)

- Ordering: a dish opens in one sheet (`DishSheet`, now with `allergenLine` and `extra`) with its options, a
  quantity stepper and "Lägg till · 165 kr"; the start page's sheet has "Beställ" (`/bestall?ratt={id}`).
- Cart: 44 px stepper, "Ändra" for options (two equal lines merge and keep both allergy texts), "Till kassan · 390 kr",
  "Klar ca" and when ordering opens. Checkout errors stand under their fields, all at once.
- Order status page: the status is the heading, then the time, "Visa vägen" or "Försök betala igen".
- Pickup later the same day: "Hämtas" in the cart (`ordering.pickupTimes`, `pickupAt` on the order), also before
  opening and while the kitchen has paused. A dish served at other times moves the time with it. An older backend
  sends no times and everything is as before.
- "Allergi? Fråga oss." when a dish has no allergen answer (`allergensNone` from the menu, optional).

Needs a backend whose ticket checkout accepts `replacesOrderId` (an older one refuses the field) and whose
order status answers with `payment` while the payment is open (without it the page waits as before).

- Catering offer: the total and the next step stand first, on a white receipt with the delivery, signing and
  payment dates; a sticky bar on phones.
- Catering request: packages are picked with "Välj" and a stepper that follows the guest count, errors stand
  under their fields, a sticky price bar up to 1073 px, and no separate contact checkbox.
- Event tickets: the button is always pressable and points at the first gap, with a sticky bar on phones. The
  event list shows one white ticket per event, and the thank-you page has a receipt and a calendar file.
- Gift card: a live preview of the card in the form and at payment, and a receipt on the thank-you page.
- New `shared/StickyBar`; `AddToCalendar` takes an optional `fileName`.
- Order status page: a guest who cancelled Swish or went back gets "Betalningen blev inte klar" and the form
  for the same payment, once two answers in a row say it is still open. No new order, no second gift card debit.
- The unpaid takeaway order is remembered in the tab (`order-unpaid:{plats}`, on the cookie page), so a new
  order replaces it after a reload too. `orderApi` gains `loadUnpaid`, `saveUnpaid` and `UnpaidOrder`.
- Event tickets: after "Ändra biljetterna" or a reload the next purchase names the unpaid one
  (`replacesOrderId`), which frees its seats at once. A corrected e-mail after a lost answer is sent once more
  as a new purchase. New texts for `previous_order_paid` and `free_tickets_sent`.
- Tickets and gift cards share one payment form (`shared/payment/PaymentIntentForm`): it prints while Stripe
  loads, says so after 20 seconds, and when it cannot start shows "Ladda om" and the phone number. "Betala" is
  off until the form is ready, and the step scrolls into view on a phone. "Ändra" on the gift card's payment step keeps what the guest typed.
- `SiteProvider` inside a router adds one schema.org `Restaurant` block (JSON-LD) for the chosen location:
  name, address, phone, opening hours, menu and whether it takes bookings.
- Welcome coupon: each error stands under the field or box it concerns (`.offer-error`, now up to three), and
  "Skicka koden" looks and is pressable from the start (no `aria-disabled`). Consent, terms and errors are 14 px in
  full ink; faulty fields use `--danger`. A site that styles `.offer-submit[aria-disabled]` can drop that rule.
- Boka bord: the best table is chosen with the time and "Fortsätt med bord N" is right there; "Välj bord själv"
  opens the list and plan below 1024 px, and from 1200 px the plan stands beside the choice. Every field fault is
  shown at once under its field. Days without times offer the next open day; closed weekdays say "Stängt". The
  numbered circles on the steps are gone (`.step-no` is no longer used). The confirmation has "Ändra eller avboka".
- The step rail (`FlowSteps`) fits a phone with six steps (card needed), also at 320 px.
- Din bokning: "Ändra bokning" and "Avboka" sit under the summary, the cancel question stands under the status.
- `AddToCalendar` takes `variant` ('filled', 'outline', 'link') and `fileName`.
- Look, after a check of a deployed site: `.order-hint` is plain text inside a card (the dashed box is only for
  `.page > .order-hint`), the ticks and stamps are readable in dark mode, the page stops below the sticky header when it
  glides to a booking step, booking errors stand clear of their field, and the step rows, the catering form and the
  legal pages fit at 320 px. Gift card amounts wrap after the width of the form. A confirmed booking has the green stamp.
- Own booking, back from 3-D Secure: the answer from the bank is no longer lost when React starts the first render over
  (seen in Safari). A changed booking was then let go without a word instead of being confirmed.
- `PhoneLink` never breaks in the middle of the number.


## 0.14.0 (2026-12-23)

Needs a backend that accepts `requestId`, `replacesOrderId` and `replacesOrderToken`: an older one
refuses the new fields.

- Resending a takeaway order, a catering request or a gift card purchase after a lost answer no longer
  creates a second one: the same content keeps the same `requestId` (gift cards: `purchaseId`) until it
  changes or the server definitely refuses. `orderApi.OrderRequest` and `cateringApi.RequestInput` gain
  the optional `requestId`; a site with its own catering form sends one to get the same protection.
- After "Ändra beställningen" the new order replaces the unpaid one (`replacesOrderId`,
  `replacesOrderToken`), which frees its gift card and discount code. If that order turns out to be
  paid, the guest is told so and gets a link to it.
- `orderApi.createOrder` waits out 503 `order_in_progress` (an earlier attempt with the same `requestId` is
  still running): the same call again after 2, 4 and 6 seconds, then a text that asks the guest to press
  again. After 409 `changed_retry` the takeaway order is sent once more with a new `requestId`, never twice.
  An answer with nothing left to pay goes to the status page.
- Order status page: an order paid after its day (`paidLate`) no longer promises food. It says that the food
  is not being prepared and that the guest should contact the restaurant for a refund. Once it is
  refunded without being cancelled, the page says that the charged part goes back, never the order total: a
  gift card's part returns only when the restaurant cancels.
- New `ErrorBoundary` (inside a router): put it around each `Suspense`, so a page that cannot be fetched after
  a new version shows a message and "Ladda om" instead of a blank site. It clears when the guest opens
  another page and never reloads by itself. The kit's own slots (gift card field, queue link) use it with a
  text of their own (`message`).
- New export `useRequestId`, for a site with its own form that sends a `requestId`.
- Gift card purchase: editing the amount, an address or the greeting makes a new purchase, and a payment
  that fails with an exception shows an error instead of a spinner.
- Each page has its own title ("Boka bord - <name>") and the site a meta description, from
  `SiteProvider` inside a router. A site's own `<title>`, `document.title` or description wins.
- Catering offer page: an answer that arrives after the page is closed no longer writes to the tab or
  starts BankID polling.
- Cookie page: the `aws-waf-token` entry now says the cookie is set when the site loads and renewed
  while the page is open, not only when a form is sent.

## 0.13.0 (2026-12-18)

Breaking for sites that call `cateringApi.acceptOffer` or read `canAccept` (the site-kit is 0.x, so
the breaking change is a minor bump).

- Catering offers are accepted with BankID only (via Booqy): the "Godkänn utan BankID" button, its form,
  `acceptOffer`, `AcceptInput`, `canAccept` and `allowSimpleAcceptance` are gone. Offers already
  accepted without BankID still show "Godkänd av" and their signed copy. The sign text says
  "Du signerar med BankID via Booqy".

## 0.12.0 (2026-12-16)

Breaking for sites that style the removed classes or call the changed exports (the site-kit is
0.x, so the breaking change is a minor bump).

- Removed from `styles.css`: `.skeleton-pills`, `@keyframes shimmer`, `.confirmation-lede` and the
  own look of `.offer-submit` (with its `::after` sheen). The welcome offer button now also carries
  `btn-primary`, so a site's `.btn-primary` rules apply to it (disabled and busy now use the
  `.btn-primary:disabled` fill instead of 0.7 opacity). The offer fields are 48 px like the button.
- Changed exports: `orderApi.kronor` and `orderApi.clock` are replaced by the shared `formatOre`
  (sv-SE `Intl`) and one `clock()` pinned to the restaurant time zone (Stockholm fallback), also for
  the queue offer; `koApi.clock` and the `ordering_table_off` text are gone.
- New shared `guestErrorPrelude`: booking, catering, order, event and gift card flows give the same
  texts for timeout, lost connection and security check. Only a `TypeError` that looks like a failed
  fetch (`fetch`, `network`, `load failed`) reads as a lost connection; other errors say "Något gick fel".
- Queue page: asks before the guest leaves the queue, shows the restaurant phone when there is no
  queue. Booking confirmation says each thing once and never prints an empty name.
- The font default stays Archivo (`--font`, `paymentFonts.sansFamily`).
- `DishSheet` closes with an exit instead of vanishing: new optional `open` prop (default true). Closed,
  the sheet stays as an `inert` `.dish-sheet-root.opening-hours-modal-root--closing` for 200 ms
  (ease-in) and is then removed; on phones it slides down (`dish-sheet-down`, the mirror of
  `dish-sheet-up`), on wider screens it fades with its backdrop. Focus goes back to the opener when
  the exit starts, reduced motion closes at once, and reopening during the exit keeps the sheet
  still (`--resumed`). `Menu` and the catering page keep the last dish while the sheet leaves.
- Manage booking page: `?steg=avboka` (before the `#token`, the guest SMS cancel link) opens straight on
  the cancel question; it still asks "Ja, avboka" first, and the token stays in the hash.

## 0.11.1 (2026-12-15)

- Catering request page: the Datum block (Leverans, Sista dag att signera, payment) is no longer
  shown once the guest has declined or the restaurant has cancelled; there is no deadline to keep.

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

## 0.10.0 (2026-12-13)

- Booking: times a closed period takes (the period itself and the booking
  length before it, the API's `closedTimes`) are grey instead of red and
  striped, still shown, `disabled` and `aria-disabled`, so Tab skips them.
  A closed or fully booked day in the date row is grey and cannot be
  chosen either (`.date-tile--closed`; the chosen day stays as it is); its
  note is in the tile's title.
- Catering BankID follows the API's signing rules: a sign answer
  `{status: 'complete', request}` (the guest's earlier order was signed in
  the app and is recorded now) shows the signed offer at once; 409
  `signing_in_progress` (another tab started an order at the same moment)
  keeps polling that order instead of showing an error;
  `signing_invalidParameters` says it is Booqy's fault and gives the
  restaurant's phone. New exports `isSigningInProgress`,
  `isRetryablePollError`; `GuestRequest.signingOpen`.
- The offer page picks up an open BankID order on load when the server
  says `signingOpen` (the tab's `sessionStorage` entry stays as a
  fallback), and asks at once when the tab becomes visible again. After
  Avbryt the tab remembers it, so `signingOpen` does not bring the box back.
- A status poll that fails on the network, with 5xx or 429 is retried after
  1, 2, 4, 8, 8 ... seconds; another 4xx stops at once, and after about
  30 s (`POLL_GIVE_UP_MS`) the page shows the error.

- Catering BankID: the QR code still changes every second, but every other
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

## 0.9.1 (2026-12-06)

- The special day with `closedIntervals` now means fully booked for online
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

## 0.9.0 (2026-12-05)

- Special day "Stängt vissa tider": public special days and the availability
  `day` may carry `closedIntervals` (the closed periods; with kind `hours`
  `intervals` is what stays open). `dayMessage` then says "Vi har stängt
  17:00-22:00 den dagen.", `specialDayRows` lists "Stängt 17:00-22:00" (kind
  `closed` stays "Stängt"), and `openStatus` also cuts hours running past
  midnight by the closed periods. Sites on 0.8.2 get the
  right open intervals and booking times, but their "Öppet till" still shows
  the weekly closing time when the next day's closed periods end an evening
  early: adopt 0.9.0 to fix that.
- Menu availability: public dishes carry `availability` (the same shape as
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

## 0.8.2 (2026-11-30)

- Flat buttons (owner 2026-11-30): no light, glow or soft shadow under any
  button, and no lift on hover. Primary, secondary and ghost buttons, the
  add (+) and party-size buttons, the checkout and mobile order bars, the
  view toggle and segmented control, and the table pick controls (free tables
  no longer glow, they pulse a crisp ring) now carry a solid or glass fill with
  a crisp edge (1px hairline) only. Hover changes the fill, never the
  shadow or position. Focus rings are unchanged. `@booqy/brand` styles
  vendored to match (`--bq-shadow-pill` is `none`, glass controls have no
  shadow). No class name or CSS variable removed. New guard test
  `src/noButtonGlow.test.ts` fails on a soft shadow, drop-shadow or hover lift
  on a button selector.

## 0.8.1 (2026-11-29)

- Catering offer page: after the guest signs (status customer_signed) it asks
  again every 20 s while the tab is visible, and at once on focus or when the
  tab becomes visible, so the restaurant's signature shows without a reload.
- Signing dates: the guest's date comes from customerSignedAt (fallback
  signedAt); once bound, "Signerad av restaurangen {date}" from
  restaurantSignedAt. The waiting state says plainly that the restaurant signs next.
- The shown offer version (offerVersion) is sent in the sign and accept
  bodies; on 409 offer_changed the page reloads the request and tells the
  guest to read the new version. From version 2 a line near the headline says the
  restaurant changed the offer (only while the guest can still act on it).
  All new fields are optional (old shapes work). A 400 "unsupported fields" about
  offerVersion from an older API is retried once without the field, so the
  release order with the application does not matter.
- The waiting refresh sends one request at a time (focus and visibilitychange together).

## 0.8.0 (2026-11-29)

- Catering never shows a price per dish or per guest (D4): not on the rows,
  not in the dish popup (`DishSheet.priceText` is now optional; without it
  no price line), not in the cart, the request or the offer. The guest sees
  dishes with portions (packages in guests, and the percent when split), fee
  lines of their own (Leveransavgift, Rengöringsavgift) and three totals:
  Pris exkl. moms, Moms and Totalt inkl. moms; a discount reads "Mängdrabatt
  10 % på maten ingår" and stands first, right under the dishes, never among
  the fee rows. On phones (up to 560 px) a catering dish row keeps a fixed
  88 px column for portions or percent, so the field never covers the dish
  text or allergens (world.css gives `.dish` two columns under 480 px).
  `cateringApi` types follow the server: no `pricePerPortion`,
  `pricePerGuest`, `unitPrice`, `subtotal` or `discount`; new `totalExVat`,
  `cleaningTrays`, `cleaningFeePerTray`, `GuestOffer`.
- Fördela mängden (valfritt), off by default: each chosen dish gets a whole
  percent, "Kvar att fördela" (aria-live), a Fördela resten helper, "≈ n
  portioner" per dish and the sum checked at the field before sending
  (`split: true`, `{dishId, percent}` without quantity); server errors with
  `field: "split"` land on the percent fields.
- Leverans: step 2 is "2. Leverans" with a Leverans group (Datum and Tid, "När
  vill du ha maten?"); a time today less than an hour ahead is stopped at Tid,
  and a server error with `field` (for example `catering_too_soon` on
  `deliveryTime`) is shown and focused at that field.
- Cleaning fee per bleck: "Ej rengjord utrustning (99 kr per bleck)" with what
  a bleck is (`cleaningFeePerTray` setting); the cart and offer show
  "Rengöringsavgift om utrustningen lämnas tillbaka orengjord: 3 bleck x
  99 kr". Older offers with a fixed fee keep their plain line.
- The offer page shows a Datum group with three separate blocks: Leverans,
  Sista dag att signera, and Fakturan ska vara betald senast (company) or
  Betalning (private, paid here when both have signed).
- The customer signs first (`signOrder: 'customer_first'`): new status
  `customer_signed` ("Du har signerat. Nu signerar restaurangen."), no sign,
  change or pay buttons until the restaurant signs, then pay (private) or the
  invoice (company). Older offers without `signOrder` keep the restaurant
  first texts. An unknown status no longer breaks the headline
  (`cateringApi.headline`, `HEADLINE`).
- `cateringApi`: `splitPortions`, `errorField`, `exVat`, `dayText`,
  `deliveryText`, `amountText`, `cleaningLabel`; new error texts
  (`already_signed`, `offer_expired`, percent errors).
- New stylesheet `catering.css` (in `styles.css`): `.catering-split`,
  `.catering-switch`, `.catering-percent`, `.catering-split-left`,
  `.catering-when`, `.catering-totals`, `.catering-sums`, `.catering-dates`.

## 0.7.2 (2026-11-29)

- Real glass instead of frosted glass (owner 2026-11-29: no CSS blur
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

## 0.7.1 (2026-11-29)

- The pointer is always the regular arrow: one `cursor: default !important` rule
  last in `styles.css` and every other `cursor` declaration removed from the
  components. Hover and press feedback on the elements is unchanged.

## 0.7.0 (2026-11-28)

- Dish popup: `DishSheet` (new export) opens when a guest taps a dish, on the
  menu (`Menu`) and on catering (`CateringPage`): the photo or the letter
  plate, name, description, allergens, diet and price; Escape, a tap outside
  or Stäng closes it and focus goes back to the dish.
- Catering dishes show their photo (`imageKey`, `imageFocus` on
  `CateringDish`, set in the restaurant's admin); the popup on catering keeps
  the catering price and has the same Portioner or Gäster field as the row.
  Catering stays its own list with its own prices.

## 0.6.3 (2026-11-28)

- Ändra bokning review fixes: a failing confirm after the card step
  (hold_expired, changed_retry, not_changeable, change_closed) leaves the card
  form with the change texts and the restaurant's phone; a retry after Stripe
  saved the card no longer confirms the SetupIntent again (`GuaranteeStep`
  `onConfirmError`); changed_retry lets a still held pick go; bookings above
  `maxPartySizeOnline` show that the restaurant changes them instead of
  Ändra bokning; a party or day change keeps the time and table while they
  still fit; back from the browser cache after leaving shows the picker
  again; `HoldBanner` takes `urgentKicker` and `changeLabel`; "1 person".
- Ändra bokning on the manage page (`ManageBooking`): while the booking is
  `changeable` the guest picks a new party size, day, time or table with the
  same picker as Boka bord (tables of the booking itself count as free), the
  pick is held for 15 minutes with the countdown (`POST .../change`, through
  the bot check like a table hold), the page shows the booking now and the
  new one with the new card guarantee fees, and Bekräfta ändringen swaps it
  (`POST .../change/{holdId}/confirm`). A new party that needs a card gets
  the card step first on the same clock (`GuaranteeStep` with
  `mode="change"` and its own `confirm`); back from a 3-D Secure redirect
  the change finishes by itself. Behåll bokningen som den är and Byt bord
  let the pick go (`DELETE .../change/{holdId}`), as does leaving the page.
  Errors say what to do: `table_taken` picks again, `hold_expired` keeps the
  booking, `changed_retry` reloads it, `change_closed` / `not_changeable`
  give the restaurant's number.
- `bookingApi`: `getChangeOptions`, `holdChange`, `confirmChange`,
  `releaseChange` and the types `ChangeOptions`, `ChangeHold`, `ChangeFees`,
  `ChangeRequest`, `ChangeResult`; `GuestReservation` has the optional
  `changeable`, `changeHold` and `changed`.
- The manage page lists the booking's tables (Bord) when their names are known.
- `testing`: `guestChangeFake()`, a fake backend for the manage page with
  Ändra bokning, usable from vitest and Playwright.
- Internal: the booking picker pieces (party, dates, times, floor plan and
  table list, hold banner) live in `features/boka/BookingPicker.tsx` and are
  shared by both flows; Boka bord looks and works as before.

## 0.6.2 (2026-11-28)

- Order menu on phones (480 px and below): a dish row with the "Ej för
  avhämtning" badge puts the badge under the text, so the dish name and
  description keep their width (they were squeezed to 17 px at 320 px).

## 0.6.1 (2026-11-24)

- Guest payments offer only card (Visa, Mastercard; Apple Pay and Google
  Pay as card wallets), Swish and Klarna; the server turns off anything
  else a restaurant's Stripe account has on (Amazon Pay, Link ...).
- The order pay step names only methods the payment actually offers: the
  redirect hint reads the order response's new optional `methods`
  (Stripe's types on the session, e.g. `['card', 'swish']`) and says
  "Med Swish kan du skickas vidare ...", "Med Klarna ..." or "Med Swish
  eller Klarna ...". Card only, or no list from the server (older API):
  "Ibland skickas du vidare en kort stund för att godkänna betalningen.",
  no method named. `OrderCreated` has the optional `methods`.
- Gift card and event pay steps no longer speak of the card only (their
  payments can also offer Swish and Klarna): the default `SecureNote`,
  "Betalningen är inte tillgänglig just nu." / "Betalningen svarar inte
  just nu ..." and "Försök igen, gärna med ett annat betalsätt.".
- `PaidWith`: an older payment with Amazon Pay, Revolut Pay or MobilePay
  (no longer offered) reads "Betald med Amazon Pay" and so on instead of
  nothing; `PaidWithMethod` has `amazon_pay`, `revolut_pay`, `mobilepay`.

## 0.6.0 (2026-11-24)

- Payment methods: orders and private catering pay with card (Visa,
  Mastercard), Apple Pay, Google Pay, Swish or Klarna; the table booking
  card guarantee takes card, Apple Pay or Google Pay. No PayPal.
- `PaymentTicket` / `PaymentPanel`: "Betalt" is stamped only when Stripe
  says the session is complete and paid (or needs no payment). Complete but
  unpaid (a method still settling) shows "Betalningen behandlas" without the
  green stamp or confetti, then hands over to the status page as before.
  `onPaid` now gets `'paid'` or `'processing'` (a callback without the
  argument still works); `PayStatus` has an optional `processing`.
  `PaidStamp` takes `pending` for the processing look (`.pay-done.is-pending`).
  The catering request page shows the same processing stamp after a
  redirect back (`?betalning=klar`) until the webhook confirms; "Betalt"
  only when Stripe said paid on the page.
- Payment Element: on screens below 768 px the methods are a radio list
  (accordion), tabs from 768 px; chosen when the form is drawn. Apple Pay
  and Google Pay explicitly `auto`, Link stays off (also in `GuaranteeStep`).
- Copy without "kort" where Swish or Klarna are possible: `SecureNote`
  default and the order pay step ("Dina betaluppgifter går direkt dit"),
  the catering offer ("Betalas här på sidan direkt efter signering") and
  form ("Du betalar online"), the order status page (failed payment; a
  cancelled order's refund goes back "till ditt kort", "via Swish, oftast
  inom några minuter" or "via Klarna", as the receipt e-mail says). The guarantee intro
  says Apple Pay and Google Pay work too.
- How the guest paid: `orderApi.GuestOrder` and `cateringApi.GuestRequest`
  have `paidWith?` (`{ method, brand?, last4? }`). The order status page and
  a paid private catering request show "Betald med Swish", "Betald med Visa
  ****4242" or "Betald med Apple Pay" under the total (`.paid-with`, the
  name with `translate="no"`). Labels in `shared/payment/paidWith.ts`, the
  same as the receipt e-mail.
- Order status, waiting for payment: "Oftast några sekunder, ibland
  längre." (Klarna can take longer than a few seconds).
- Sites that use `PaymentPanel` with their own button: `PayStatus.paid` is
  now only true once Stripe says paid; check `PayStatus.processing` too to
  hide the button while a method settles. `PayOutcome` and `PaidWith` are
  exported for typing `onPaid` and the API's `paidWith`.
- Order page: a payment still settling no longer empties the cart (the
  status page does that once it sees it paid), so "Försök igen" after a
  declined method keeps the food.
- A cancelled order whose refund came back (`refundIssue` from the API,
  Swish declined it): the status page says the restaurant pays back another
  way instead of promising the method.
- Catering request page: after three minutes without a confirmation the
  Betala button comes back with a short note (a declined Swish or Klarna
  payment also returns with `?betalning=klar`); it no longer waits forever.
- "Betald med kort" is one text node, so the page translator gets the whole
  phrase.

- Booking page (`BookingFlow`): a table id is never shown. The table chips,
  the hold banner, the "Ditt bord" line, the receipt, the reason texts and
  the combination note name a table by the label the API sends for the
  slot's own layout version (availability `label`, the hold's and booking's
  `tableLabels`), then by its label from the active layout, then neutrally
  ("Ett bord", "Bordet", "2 bord"). So a slot after a scheduled layout
  cutover shows the number the staff email and the admin show, and the plans
  draw the same numbers as the chips. The receipt leaves out the Bord row
  when a label is unknown.
- Floor plans number tables over all floors, as the list, the receipt, the
  admin and the staff email do (floor 2 no longer starts again at "Bord 1"):
  new optional `labels` prop on `FloorPlanSvg` and `FloorPlan3D`. Without it
  they number the floor on its own as before.
- A table's own name is shown as it is ("Bar", not "Bord Bar"), also in the
  plans' aria-labels and tooltips, the reason texts ("Terrassen har redan en
  bokning kl 18:00") and the order status sentences ("Vi serverar vid Bar",
  "vid bord 3", else "vid ditt bord").
- Reads the new optional API fields: `label` on availability tables and
  unavailable tables, `tableLabels` on holds and guest reservations. Works
  against an older API too (layout labels, then the neutral text).

## 0.5.1 (2026-11-21)

- `MarketingConsent`: the checkbox only has `aria-controls` while the channel
  choice it points at is on the page (ticked, more than one channel). Before,
  it pointed at a missing id, which axe reports as critical
  (aria-valid-attr-value).
- `DateInput`: on touch screens and below 1024 px the calendar button is
  44 x 44 px (was 32 px), as are the calendar's month arrows. Same icon; the
  field keeps room for it.
- `DateInput` calendar: weekday headers in the site language from `Intl`
  (one letter in Arabic and Persian, three in English and Spanish) with
  `translate="no"`. Before, the page translator wrote full Arabic and Persian
  day names that pushed Sunday out of the calendar.

## 0.5.0 (2026-11-21)

First release after 0.3.0 (0.4.0 below was never published), so sites move
from 0.3.0 straight to 0.5.0 and get both sections.

- Checkboxes (`.booking-check`) are visible before hover again: they draw
  their border and fill from `--ink` instead of `--control-bg` and
  `--control-line`, which no theme defined. Sites can delete their checkbox
  override.
- Removed: the `.pay-back` class (from `styles.css` and the markup) and the
  checkbox variables `--control-bg` and `--control-line`. No site used them.

- Languages: Swedish (default), English, Spanish, Arabic and Persian on every
  site. `SiteProvider` now includes `LanguageProvider`; new exports
  `LanguagePicker`, `LanguageProvider`, `useLanguage`, `useKeepTerms`,
  `LANGUAGES`, `PICKER_LABEL`, `DEFAULT_LANG`, `isLang`, `currentLang`, `Flag`,
  `MachineTranslationNote`, `formatDate`, `formatTime`, `formatWeekday`,
  `formatNumber`, `LANG_KEY` and the types `Lang`, `Language`,
  `LanguageContextValue`. See README "Languages".
- The page translator (`shared/lang/translator.ts`) translates text and the
  `placeholder`, `aria-label`, `aria-description`, `alt` and `title`
  attributes in place through `POST /translate` (`/api/translate` behind the
  WAF: added to the guarded paths), with memory and `sessionStorage` caches
  (`booqy-lang-cache:{språk}`). `booqy-lang` (localStorage) holds the choice;
  Anar's `anar-lang` is moved over once. Both keys are in the storage registry.
- `Select`: optional `valueLabel` (button content), `listLabel` (list name and
  sheet title), `noTranslate` and `align` ('end' anchors the list to the
  button's end edge; the list also follows `dir="rtl"`).
- `translate="no"` on dish names, cart and order lines, codes, the
  restaurant and location names the kit draws, `PhoneLink` (also `dir="ltr"`),
  `Plate` and every guest value shown back (manage booking, order status,
  checkout, catering request, tickets). Floor plans and the opening hours
  table are `dir="ltr"`.
- RTL: the kit's and the vendored brand styles use logical properties
  (`margin-inline-*`, `padding-inline-*`, `inset-inline-*`, `text-align:
  start/end`, `border-inline-*`); back arrows and progress bars flip in RTL.
  New stylesheet `styles/lang.css` (picker, flags, note, pending state).
- Legal pages and `GuaranteeTermsText` show `MachineTranslationNote` outside
  Swedish. Bookings send `language: 'en'` for en, es, ar and fa; Stripe's
  locale follows the language (fa falls back to en).
- Live test fixes: the first-load veil now lasts until the page's first data
  (menu, catering) is fetched and translated, at most 2.5 s, with a thin
  loading bar (`.lang-veil-bar`); menu and catering data are translated before
  they are rendered (new export `prefetchTexts`), so no text is swapped in
  front of the guest (layout shift in ar and fa). Textarea placeholders, iframe
  titles (not Stripe or the WAF) and the page description in `<head>`
  (`meta[name=description]`, `og:title`, `og:description`) are translated.
  Clock times are sent as a template, so a countdown ("Bordet hålls i 14:59")
  is one translation; "kl" before a time is dropped outside Swedish. The
  picker shows a small dot and a hand-written note (`PARTIAL_NOTE`) when part
  of the page could not be translated. Split sentences joined (hold banner,
  booking summary, booking length, queue offer, last order, restaurant name
  sentences); catering dish lists in packages are `translate="no"`; catering
  prices read "per portion" and "per gäst"; the booking date tiles show the
  weekday and month in the guest's language (Intl, `translate="no"`); "Till
  slutet av dagen" in the storage list is reworded so it translates.
- Booking: "Fler än 12 personer? Ring ..." is one text node before the phone
  link (and one sentence without a phone), so it is translated as a whole.
- Booking horizon: the date list runs from today through today + 21 days,
  whole days in the restaurant's time zone (22 dates; it was 21, today to
  today + 20), the same rule as the server, which now accepts every time on
  the last day. New export `bookingApi.BOOKING_HORIZON_DAYS` (21);
  `bookableDates(today)` returns 22 dates by default (the optional second
  argument is still the number of dates). The "more than N days ahead"
  refusal reads "Det går att boka högst N dagar fram." with N from the server.

## 0.4.0 (2026-11-18)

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
- Card guarantee for a booking made by phone: the guest's SMS links to
  `/bokning/<plats>/<id>#<token>`, and while the booking is `pending` with
  `setup` in the guest view, `ManageBookingPage` shows the same card step as
  the booking flow (`GuaranteeStep`, with the booking's details above the
  terms): "0 kr dras nu." and the fees for the party from the booking's
  `guarantee` snapshot. Stripe's `return_url` is the same manage page, which
  finishes the booking (`POST .../confirm` with the manage token) and shows
  the saved card guarantee. The hold time is the real time left from
  `setup.expiresAt` (falls back to `pendingExpiresAt`), so a 30 min phone hold
  reads right. Pending without `setup` keeps "Bokningen blev inte klar",
  except with `setupUnavailable` while the hold still runs (Stripe could not
  be asked): then "Kortformuläret kunde inte hämtas just nu", the time the
  table is held until and "Försök igen". Back from a failed or cancelled
  3-D Secure (`redirect_status` not `succeeded`) the card form shows the
  bank error; Stripe's query parameters are removed from the address.
- `GuaranteeStep` takes optional `children`, shown under its intro, and
  `initialError`, shown at the card form.
- `GuestReservation`: `setup` is documented for the manage page too; new
  optional `pendingExpiresAt` and `setupUnavailable`.
- `NOTHING_CHARGED` is now "0 kr dras nu." (card step, `GuaranteeNotice`,
  terms list while pending).
- `BackButton` from customer-front-end (origin/dev d7b9c3d): one secondary
  pill with an arrow for order checkout, cart edit, payment and the catering
  offer.

## 0.3.0 (2026-11-17)

Caught up with `customer-front-end/packages/site-kit` (origin/dev bf3e23f,
2026-11-17). The live restaurant sites build from this package, so these
changes, made in the customer copy from 2026-10-28 on, never reached them.
`src/` is now identical to the customer copy apart from the package name and
one test (`npm run sync:check` shows it).

New for guests (each behind its plan feature, see Routes below):

- Presentkort: buy a gift card (`/presentkort`), check the balance
  (`/presentkort/saldo`), and pay part or all of an order with one
  (`GiftCardField` in Beställ; a card covering the order skips Stripe).
- Evenemang: list and detail (`/evenemang`, `/evenemang/:eventId`), buy
  tickets, Wallet buttons and resale on `/biljett`, receive a ticket on
  `/biljett/ta-emot`.
- Kö: join the waiting list on `/ko` when `location.waitlist.publicJoin`.
- Menu: the restaurant's own categories (not just the four defaults),
  allergens, add-ons (`OptionPicker`, priced per choice, sent to the kitchen
  ticket), dish photos cropped at the restaurant's focal point, load retry.
- `KassanPage`: an old table QR code (`/bestall?bord=...`) says "Beställ och
  betala i kassan" with links to the menu and booking.

Fixes from the 2026-11-14 to 2026-11-17 guest site audits: failed fields get
focus, Swedish fallback errors that say who acts (with the restaurant's
phone), the late-cancel fee checkbox, the opening hours dialog focus, Stripe
loads only at payment, storage names on the cookie page, catering errors per
field (date, time, notes) and the BankID signing "try again", the calendar
next to its field and keyboard focus, form fields inside their cards at every
width, 44 px tap targets and dishes that fit at 320 px, the checkout button
above the footer on phones and tablets, and the status page keeping the
pickup/table line.

Look: branded dropdowns (`Select`, never the OS menu), skeletons while pages
load (`SkelCard`), the click sound (`SoundToggle`, `installSound`), the theme
switch sweep (`switchTheme`), the Booqy palette in the default styles and the
Stripe form (`paymentFonts.sansFamily`).

New exports: `KassanPage`, `isTableQrLink`, `Select`, `SELECT_SHEET_QUERY`,
`SoundToggle`, `installSound`, `setSound`, `soundOn`, `useSound`,
`sitePages` (lazy loaders for every page), `SkelCard`, `allergenText`,
`DEFAULT_CATEGORIES`, `getPublicMenuWithCategories`, `menuImagePosition`,
`GIFT_CARD_PURCHASE_KEY`, `SOUND_KEY`, `TICKET_PURCHASE_KEY`,
`WAITLIST_TOKEN_PREFIX` and the types `MenuCategoryEntry`, `OptionGroup`,
`LocationWaitlist`, `SiteFeatureKey`, `SiteSlotId`, `Select*`.

`@booqy/brand` (Booqy's components: `Bar`, `Button`, `Printing` ...) is not
published, so its source is in `src/vendor/brand` and bundled into `dist/`;
its styles are in `site-kit.css` (all `bq-` classes and `--bq-` variables, so
nothing collides with a site's own CSS). No new dependency for sites.

Breaking (types and behaviour; nothing removed from `index.ts`):

- Ordering at the table is gone: `/bestall` is pickup only and
  `/bestall?bord=<code>` belongs on `KassanPage` (`isTableQrLink`).
  `OrderRequest.mode` is `'pickup'`, `getOrdering(locationId)` takes no table
  code, `OrderingState.table`/`forTable`, `SiteLocation.ordering.table` and
  the `order-table-code` storage are removed.
- `MenuCategory` is now `string` (a `categoryId`), `CATEGORY_LABEL` is
  `Record<string, string>` and `PublicMenuItem.imageKey` can be `null`.
  `useMenuList()` returns `categories` and `retry`, `filter` is a string.
- `OrderCreated.clientSecret`/`stripeAccount` are optional (missing when a
  gift card pays everything).
- The default styles follow the Booqy look of the guest site, so a site
  without its own overrides looks different.

Sites: add the routes for the new pages (as `customer-front-end/src/App.tsx`):
`presentkort`, `presentkort/saldo` (`features.giftCards`), `ko`
(`features.waitlist` and `location.waitlist.publicJoin`), `evenemang`,
`evenemang/:eventId`, `biljett`, `biljett/ta-emot` (`features.events`), and
route `/bestall?bord=` to `KassanPage`.

## 0.2.0 (2026-11-17)

- Bot check moved from Cloudflare Turnstile to AWS WAF. Breaking:
  `TurnstileWidget` is removed, and `SiteConfig.turnstile` is replaced by
  the optional `botCheck` (`{ integrationUrl }`). The API client loads the
  WAF script in the background and sends the guarded form posts (booking,
  table hold, order, catering request, offer signup, gift cards, event
  tickets, waitlist) to `/api` on the site's own domain (CloudFront,
  infrastructure network/waf-sites) with the `aws-waf-token` cookie; no
  widget and no token field. New errors `bot_check_unavailable` and
  `bot_check_failed` get Swedish guest copy, and the cookie page lists
  `aws-waf-token` instead of Turnstile. Nothing to change in a site except
  removing any direct `TurnstileWidget` use.
- Phone numbers: a Swedish mobile number typed without the 0 ("70 174 06 05")
  becomes +46701740605 in `PhoneInput`/`toE164` and is accepted by
  `normalizePhone`, which now lives in `shared/phone` and also refuses
  Swedish numbers of the wrong length (same rules as the server). New
  `formatPhoneNational` ("070-174 06 05"), `phoneHref` ("tel:+46701740605")
  and `PhoneLink`; the guest pages (also the privacy policy contact) show
  restaurant numbers that way. 010 and 020 numbers get a 2-digit prefix,
  and only the mobile series (070, 072, 073, 076, 079) are split as 07x, so
  "+46771123456" shows as "0771-12 34 56".
- No pure white (owner, 2026-11-13): every white in the styles, Stripe field
  fallbacks and QR codes is off-white (#fdfaf6). `textOn` and `accentPair`
  measure text contrast against that off-white and return `#fdfaf6` instead
  of `#ffffff`, so a few mid-tone restaurant colours now get near-black text.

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
