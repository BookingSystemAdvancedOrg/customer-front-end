import { useId, type ReactNode, type Ref } from 'react'

interface Props {
  no: number
  title: string
  /** Stänger av stegets kontroller (bordet hålls). */
  disabled?: boolean
  busy?: boolean
  enter?: boolean
  stepRef?: Ref<HTMLDivElement>
  /** Rubriken tar emot fokus (tabIndex -1) när den har en ref. */
  titleRef?: Ref<HTMLHeadingElement>
  children: ReactNode
}

/**
 * Ett bokningssteg: glaskortet är en div (role="group" med rubriken som namn),
 * inte en <fieldset>. WebKit lägger absoluta barn i en fieldset under dess
 * legend, så linsen hamnade fel där. Fieldseten inuti (display: contents)
 * finns bara kvar för att disabled ska stänga av alla kontroller i steget.
 */
export function BookingStep({ no, title, disabled, busy, enter, stepRef, titleRef, children }: Props) {
  const id = useId()
  return (
    <div
      ref={stepRef}
      className={`booking-step${enter ? ' step-enter' : ''}`}
      role="group"
      aria-labelledby={id}
      aria-busy={busy || undefined}
      data-disabled={disabled || undefined}
    >
      <h2 id={id} ref={titleRef} className="booking-step-title" tabIndex={titleRef ? -1 : undefined}>
        <span className="step-no">{no}</span>
        {title}
      </h2>
      <fieldset className="booking-step-fields" role="none" disabled={disabled}>
        {children}
      </fieldset>
    </div>
  )
}
