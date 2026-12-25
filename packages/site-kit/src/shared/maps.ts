/** Vägen hit: adressen som en sökning i kartan (öppnas i kartappen på en telefon). */
export const mapsHref = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
