/** "18:32" i restaurangens tidszon (Stockholm när den saknas eller är okänd). Tomt om tiden saknas eller är ogiltig. */
export function clock(iso: string | undefined | null, timeZone?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const format = (tz: string) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
  try {
    return format(timeZone || 'Europe/Stockholm')
  } catch {
    return format('Europe/Stockholm')
  }
}
