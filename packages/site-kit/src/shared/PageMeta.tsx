import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import type { SiteConfig, SiteLocation } from './site'

/**
 * Titel per sida och en beskrivning (meta description) på restaurangens
 * webbplats, så att flikar, skärmläsare och sökträffar kan skilja sidorna åt.
 * Sajtens egna går före: titeln byts bara medan den fortfarande är den kitet
 * skrev (inte efter en <title> eller document.title från sajten), och
 * beskrivningen läggs bara till när sidan inte har någon. Sajter med en egen
 * SEO-komponent skriver över båda.
 *
 * Och platsen som visas för sökmotorerna (schema.org Restaurant): namn,
 * adress, telefon, öppettider och länken till menyn.
 */

/** Samma sökvägar som sajtmallen; okända sökvägar heter bara som restaurangen. */
const TITLES: [RegExp, string][] = [
  [/^\/meny$/, 'Meny'],
  [/^\/boka-bord$/, 'Boka bord'],
  [/^\/bokningsvillkor$/, 'Bokningsvillkor'],
  [/^\/bokning\//, 'Din bokning'],
  [/^\/bestall$/, 'Beställ'],
  [/^\/bestallning\//, 'Din beställning'],
  [/^\/catering$/, 'Catering'],
  [/^\/catering\//, 'Din cateringförfrågan'],
  [/^\/om-oss$/, 'Om oss'],
  [/^\/kontakt$/, 'Kontakt'],
  [/^\/integritetspolicy$/, 'Integritetspolicy'],
  [/^\/cookies$/, 'Cookies'],
  [/^\/presentkort$/, 'Presentkort'],
  [/^\/presentkort\/saldo$/, 'Saldo på presentkort'],
  [/^\/ko$/, 'Kö'],
  [/^\/evenemang(\/|$)/, 'Evenemang'],
  [/^\/biljett$/, 'Dina biljetter'],
  [/^\/biljett\/ta-emot$/, 'Ta emot biljett'],
]

// Textnoden kitet skrev sist. document.title = ... från sajten byter nod, och
// en <title> från React hamnar först i <head>; översättaren ändrar bara texten.
let written: ChildNode | null = null

const titleNode = () => document.querySelector('head > title')?.firstChild ?? null

export function claimTitle(title: string): void {
  document.title = title
  written = titleNode()
}

function description({ tenant }: SiteConfig): string {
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
    const path = pathname.replace(/\/+$/, '')
    const label = TITLES.find(([pattern]) => pattern.test(path))?.[1]
    claimTitle(label ? `${label} - ${config.tenant.name}` : config.tenant.name)
  }, [pathname, config])

  useEffect(() => {
    if (document.querySelector('meta[name="description"]')) return
    const meta = document.createElement('meta')
    meta.name = 'description'
    meta.content = description(config)
    document.head.appendChild(meta)
  }, [config])

  useEffect(() => {
    const script = document.createElement('script')
    script.type = 'application/ld+json'
    script.textContent = restaurantJson(config, location)
    document.head.appendChild(script)
    return () => script.remove()
  }, [config, location])

  return null
}
