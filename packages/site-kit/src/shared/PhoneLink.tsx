import type { AnchorHTMLAttributes } from 'react'
import { formatPhoneNational, phoneHref } from './phone'

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'children'> & {
  /** Numret som det sparas, helst E.164 ("+46701740605"). */
  phone: string
}

/** Ett klickbart nummer: visas "070-174 06 05", ringer "tel:+46701740605". Bryts aldrig mitt i numret. */
export function PhoneLink({ phone, style, ...rest }: Props) {
  return (
    <a href={phoneHref(phone)} translate="no" dir="ltr" style={{ whiteSpace: 'nowrap', ...style }} {...rest}>
      {formatPhoneNational(phone)}
    </a>
  )
}
