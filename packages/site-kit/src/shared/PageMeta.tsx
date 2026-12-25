import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import type { SiteConfig, SiteLocation } from './site'

/**
 * Titel per sida och en beskrivning (meta description) på restaurangens
 * webbplats, så att flikar, skärmläsare och sökträffar kan skilja sidorna åt.
 * Sajtens egna går före: titeln byts bara medan den fortfarande är den kitet
 * skrev (inte efter en <title> eller document.title från sajten), och
 * beskrivningen skrivs bara när sidan inte har någon egen. Sajter med en egen
 * SEO-komponent skriver över båda.
 *
 * Och platsen som visas för sökmotorerna (schema.org Restaurant): namn,
 * adress, telefon, öppettider och länken till menyn.
 */

/**
 * Samma sökvägar som sajtmallen: titeln, och sidans beskrivning utan
 * restaurangens namn ('... hos <namn>.'). Okända sökvägar heter bara som
 * restaurangen och får startsidans beskrivning.
 */
const PAGES: [RegExp, string, string][] = [
  [/^\/meny$/, 'Meny', 'Se menyn med rätter, priser och allergener'],
  [/^\/boka-bord$/, 'Boka bord', 'Välj dag, tid och bord och boka direkt'],
  [/^\/bokningsvillkor$/, 'Bokningsvillkor', 'Vad som gäller när du bokar, ändrar och avbokar bord'],
  [/^\/bokning\//, 'Din bokning', 'Se, ändra eller avboka ditt bord'],
  [/^\/bestall$/, 'Beställ', 'Beställ och betala mat för avhämtning'],
  [/^\/bestallning\//, 'Din beställning', 'Följ din beställning'],
  [/^\/catering$/, 'Catering', 'Beställ catering till festen eller mötet'],
  [/^\/catering\//, 'Din cateringförfrågan', 'Se offerten och följ din cateringförfrågan'],
  [/^\/om-oss$/, 'Om oss', 'Läs om maten och människorna'],
  [/^\/kontakt$/, 'Kontakt', 'Hitta adress, telefon och öppettider'],
  [/^\/integritetspolicy$/, 'Integritetspolicy', 'Så hanteras dina personuppgifter'],
  [/^\/cookies$/, 'Cookies', 'Vad som sparas i din webbläsare när du bokar och beställer'],
  [/^\/presentkort$/, 'Presentkort', 'Köp ett presentkort'],
  [/^\/presentkort\/saldo$/, 'Saldo på presentkort', 'Se hur mycket som finns kvar på ditt presentkort'],
  [/^\/ko$/, 'Kö', 'Ställ dig i kö till ett bord'],
  [/^\/evenemang(\/|$)/, 'Evenemang', 'Se kommande evenemang och köp biljetter'],
  [/^\/biljett$/, 'Dina biljetter', 'Se och dela dina biljetter'],
  [/^\/biljett\/ta-emot$/, 'Ta emot biljett', 'Ta emot en biljett till ett evenemang'],
]

// Textnoden kitet skrev sist. document.title = ... från sajten byter nod, och
// en <title> från React hamnar först i <head>; översättaren ändrar bara texten.
let written: ChildNode | null = null

// Beskrivningen kitet skrev, och texten den fick.
let ownMeta: HTMLMetaElement | null = null
let ownText = ''

const titleNode = () => document.querySelector('head > title')?.firstChild ?? null

export function claimTitle(title: string): void {
  document.title = title
  written = titleNode()
}

const pageOf = (pathname: string) => PAGES.find(([pattern]) => pattern.test(pathname.replace(/\/+$/, '')))

function description({ tenant }: SiteConfig, pathname: string): string {
  const own = pageOf(pathname)?.[2]
  if (own) return `${own} hos ${tenant.name}.`
  const offers = [
    'se menyn',
    ...(tenant.features.reservations ? ['boka bord'] : []),
    ...(tenant.features.ordering ? ['beställ mat för avhämtning'] : []),
  ]
  const list = offers.length > 1 ? `${offers.slice(0, -1).join(', ')} och ${offers.at(-1)}` : offers[0]
  return tenant.branding.tagline
    ? `${tenant.name}: ${tenant.branding.tagline}`
    : `${list[0].toUpperCase()}${list.slice(1)} hos ${tenant.name}.`
}

/** Restaurangen som JSON-LD. Tider över midnatt (18:00-02:00) skrivs som de är: så vill schema.org ha dem. */
function restaurantJson({ tenant }: SiteConfig, location: SiteLocation): string {
  const { name } = location
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: !name ? tenant.name : name.includes(tenant.name) ? name : `${tenant.name} ${name}`,
    url: window.location.origin,
    address: location.address || undefined,
    telephone: location.phoneNumber || undefined,
    menu: `${window.location.origin}/meny`,
    openingHoursSpecification: Object.entries(location.businessHours ?? {}).flatMap(([day, ranges]) =>
      (ranges ?? []).map(({ opensAt, closesAt }) => ({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: `https://schema.org/${day[0].toUpperCase()}${day.slice(1)}`,
        opens: opensAt,
        // Samma tid två gånger betyder stängt; dygnet runt är 00:00-23:59.
        closes: closesAt === opensAt ? '23:59' : closesAt,
      }))),
    ...(tenant.features.reservations ? { acceptsReservations: true } : {}),
  }
  // < kodas: ett namn med </script> får aldrig avsluta blocket.
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

/** Ligger före sajtens innehåll, så att sajtens egna effekter körs efter. */
export function PageMeta({ config, location }: { config: SiteConfig; location: SiteLocation }) {
  const { pathname } = useLocation()

  useEffect(() => {
    if (!written || titleNode() !== written) return
    const label = pageOf(pathname)?.[1]
    claimTitle(label ? `${label} - ${config.tenant.name}` : config.tenant.name)
  }, [pathname, config])

  useEffect(() => {
    // Sajtens egen beskrivning vinner: en annan tagg, eller kitets som sajten skrivit om.
    const all = [...document.querySelectorAll<HTMLMetaElement>('meta[name="description"]')]
    if (all.some((m) => m !== ownMeta)) {
      ownMeta?.remove()
      return
    }
    if (all.length > 0 && ownMeta?.content !== ownText) return
    ownMeta ??= document.createElement('meta')
    ownMeta.name = 'description'
    ownMeta.content = ownText = description(config, pathname)
    if (all.length === 0) document.head.appendChild(ownMeta)
  }, [config, pathname])

  useEffect(() => {
    const script = document.createElement('script')
    script.type = 'application/ld+json'
    script.textContent = restaurantJson(config, location)
    document.head.appendChild(script)
    return () => script.remove()
  }, [config, location])

  return null
}
