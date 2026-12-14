import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { PhoneLink, Select, useLocationInfo, useSite } from '@booqy/site-kit'
import { Button } from '@booqy/brand'
import { InfoTip } from '../../shared/InfoTip'

type FieldName = 'name' | 'email' | 'subject' | 'message'

const FIELD_IDS: Record<FieldName, string> = {
  name: 'kontakt-name',
  email: 'kontakt-email',
  subject: 'kontakt-subject',
  message: 'kontakt-message',
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Hur länge "Adressen är kopierad" står kvar innan knappen blir sig själv igen. */
const COPIED_MS = 2400

const SUBJECT_OPTIONS = [
  { value: 'rekommendation', label: 'Rekommendation' },
  { value: 'klagomal', label: 'Klagomål' },
  { value: 'forsaljare', label: 'Försäljare' },
  { value: 'ovrigt', label: 'Övrigt' },
]

/**
 * Kontakt. Det finns ingen meddelande-endpoint: formuläret öppnar ett
 * mailto:-utkast i besökarens e-postklient, till den valda platsens (eller
 * restaurangens) e-postadress från GET /site-config. Utan e-postprogram
 * händer inget synligt, så efter klicket visas adressen med en kopieringsknapp.
 */
export default function KontaktPage() {
  const { email, phone, address } = useLocationInfo()
  const { config } = useSite()
  const [name, setName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [opened, setOpened] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  // Första fältet som saknar något: markerat, i fokus, med vad gästen ska göra.
  const [invalid, setInvalid] = useState<{ field: FieldName; text: string } | null>(null)
  const [shake, setShake] = useState(0)
  const copiedTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copiedTimer.current), [])

  const subjectLabel = useMemo(
    () => SUBJECT_OPTIONS.find((opt) => opt.value === subject)?.label ?? subject,
    [subject],
  )

  function firstInvalid(): { field: FieldName; text: string } | null {
    if (!name.trim()) return { field: 'name', text: 'Fyll i ditt namn.' }
    if (!contactEmail.trim()) return { field: 'email', text: 'Fyll i din e-post.' }
    if (!EMAIL.test(contactEmail.trim())) return { field: 'email', text: 'Kontrollera e-postadressen.' }
    if (!subject) return { field: 'subject', text: 'Välj ett ämne.' }
    if (!message.trim()) return { field: 'message', text: 'Skriv ditt meddelande.' }
    return null
  }

  function fieldProps(field: FieldName) {
    const on = invalid?.field === field
    return {
      'aria-invalid': on || undefined,
      'aria-describedby': on ? `${FIELD_IDS[field]}-error` : undefined,
    }
  }

  function fieldError(field: FieldName) {
    return invalid?.field === field ? (
      <p className="contact-form-error" id={`${FIELD_IDS[field]}-error`}>{invalid.text}</p>
    ) : null
  }

  function edited(field: FieldName) {
    if (invalid?.field === field) setInvalid(null)
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const bad = firstInvalid()
    if (bad) {
      setInvalid(bad)
      setShake((n) => n + 1)
      document.getElementById(FIELD_IDS[bad.field])?.focus()
      return
    }
    setInvalid(null)
    const mailSubject = `Kontakt ${config.tenant.name} - ${subjectLabel}`
    const mailBody = `Namn: ${name}\nE-post: ${contactEmail}\nÄmne: ${subjectLabel}\n\n${message}`
    window.location.href = `mailto:${email}?subject=${encodeURIComponent(mailSubject)}&body=${encodeURIComponent(mailBody)}`
    setOpened(true)
  }

  function copyAddress() {
    const fail = () => {
      setCopied(false)
      setCopyFailed(true)
    }
    if (!navigator.clipboard?.writeText) return fail()
    navigator.clipboard.writeText(email).then(() => {
      setCopyFailed(false)
      setCopied(true)
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopied(false), COPIED_MS)
    }, fail)
  }

  function fieldClass(field: FieldName) {
    return `contact-form-field${invalid?.field === field ? ' is-invalid' : ''}`
  }

  // Skakningen spelas om vid varje nytt försök (nyckeln i data-shake byts).
  function shakeProps(field: FieldName) {
    return invalid?.field === field ? { 'data-shake': shake % 2 ? 'a' : 'b' } : {}
  }

  return (
    <>
      <section className="photo-hero">
        <h1>Kontakt</h1>
        {(phone || address) && (
          <p className="hero-sub">
            {address}
            {address && phone && ' · '}
            {phone && <PhoneLink phone={phone} />}
          </p>
        )}
      </section>

      {!email && (
        <p className="notice" role="status">
          {phone ? <>Ring oss på <PhoneLink phone={phone} />.</> : 'Kontaktuppgifter saknas just nu.'}
        </p>
      )}

      {email && (
      // Pilot för @booqy/brand: knappen är märkets Button i restaurangtemat, så den
      // får restaurangens färg (--tenant-*) i stället för Booqys espresso.
      <form className="contact-form" data-bq-theme="restaurant" onSubmit={handleSubmit} noValidate>
        <div className={fieldClass('name')} {...shakeProps('name')}>
          <label htmlFor="kontakt-name">Namn</label>
          <input
            id="kontakt-name"
            name="name"
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              edited('name')
            }}
            {...fieldProps('name')}
          />
          {fieldError('name')}
        </div>

        <div className={fieldClass('email')} {...shakeProps('email')}>
          <label htmlFor="kontakt-email">E-post</label>
          <input
            id="kontakt-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={contactEmail}
            onChange={(e) => {
              setContactEmail(e.target.value)
              edited('email')
            }}
            {...fieldProps('email')}
          />
          {fieldError('email')}
        </div>

        <div className={fieldClass('subject')} {...shakeProps('subject')}>
          <label htmlFor="kontakt-subject">Ämne</label>
          <Select
            id="kontakt-subject"
            name="subject"
            required
            value={subject}
            onChange={(v) => {
              setSubject(v)
              edited('subject')
            }}
            placeholder="Välj ämne"
            options={SUBJECT_OPTIONS}
            {...fieldProps('subject')}
          />
          {fieldError('subject')}
        </div>

        <div className={fieldClass('message')} {...shakeProps('message')}>
          <label htmlFor="kontakt-message">Meddelande</label>
          <textarea
            id="kontakt-message"
            name="message"
            required
            rows={5}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value)
              edited('message')
            }}
            {...fieldProps('message')}
          />
          {fieldError('message')}
        </div>

        <div className="contact-form-submit">
          <Button type="submit" variant="primary" wide>
            Öppna i e-postprogrammet
          </Button>
          <InfoTip label="Hur skickas meddelandet?">Skriv ditt meddelande här, så öppnas det i ditt e-postprogram.</InfoTip>
        </div>
        {/* Live-regionen finns alltid, så skärmläsare läser upp texten när den fylls. */}
        <p className="contact-form-status" role="status">
          {opened && (
            <>
              Öppnades inget? Mejla oss på <a href={`mailto:${email}`}>{email}</a>.{' '}
              <Button type="button" variant="secondary" size="sm" className={`copy-btn${copied ? ' is-copied' : ''}`} onClick={copyAddress}>
                {copied ? (
                  <span className="copy-btn-label" key="done">
                    <svg className="copy-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" /></svg>
                    Adressen är kopierad
                  </span>
                ) : (
                  <span className="copy-btn-label" key="copy">Kopiera adressen</span>
                )}
              </Button>
              {copyFailed && <> Kunde inte kopiera. Markera adressen och kopiera den själv.</>}
            </>
          )}
        </p>
      </form>
      )}
    </>
  )
}
