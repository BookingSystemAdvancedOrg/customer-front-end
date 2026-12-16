const formatters = new Map<number, Intl.NumberFormat>()

function formatter(digits: number): Intl.NumberFormat {
  let f = formatters.get(digits)
  if (!f) {
    f = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    formatters.set(digits, f)
  }
  return f
}

/** Belopp i öre som "3 500 kr" eller "49,50 kr" (inga decimaler när beloppet är jämnt). Tomt värde blir 0 kr. */
export function formatOre(ore: number | undefined | null): string {
  const value = Number(ore ?? 0) / 100
  return `${formatter(Math.round(value * 100) % 100 ? 2 : 0).format(value)} kr`
}
