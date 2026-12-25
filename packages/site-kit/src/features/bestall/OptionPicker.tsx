import { useId, useState } from 'react'
import { allergenAnswer, optionsOre, ore, validPicks } from '../meny/menuApi'
import type { PublicMenuItem } from '../meny/menuApi'
import { DishSheet } from '../../shared/DishSheet'
import { kronor, MAX_QUANTITY } from './orderApi'
import type { OptionPick } from './orderApi'

/**
 * Rättens ruta på beställningssidan: DishSheet med tillvalen (ett val i en
 * grupp med "Ett val" är radioknappar, med "Inget" när gruppen är valfri,
 * annars kryssrutor upp till gruppens max) och foten med antal och knapp.
 * Priset på knappen följer tillval och antal; servern räknar om det.
 */
export function OptionPicker({
  dish,
  open = true,
  picks: initialPicks,
  quantity: initialQuantity = 1,
  saving = false,
  canOrder,
  closed,
  onSubmit,
  onClose,
}: {
  dish: PublicMenuItem
  open?: boolean
  /** Radens val och antal när gästen ändrar en rad i varukorgen. */
  picks?: OptionPick[]
  quantity?: number
  saving?: boolean
  /** Knappen är av tills platsen har svarat att det går att beställa. */
  canOrder: boolean
  /** Varför det inte går att beställa just nu. */
  closed?: string | null
  onSubmit: (picks: OptionPick[], quantity: number) => void
  onClose: () => void
}) {
  const titleId = useId()
  const reasonId = useId()
  const groups = dish.options ?? []
  // Förvalt: första valet i en grupp som krävs och bara tillåter ett.
  const [picks, setPicks] = useState<OptionPick[]>(() => initialPicks ?? groups
    .filter((g) => g.required && g.maxChoices === 1 && g.choices[0])
    .map((g) => ({ group: g.name, choice: g.choices[0].name })))
  const [quantity, setQuantity] = useState(initialQuantity)
  const total = (ore(dish.price) + optionsOre(dish, picks)) * quantity

  function clearGroup(group: string) {
    setPicks((prev) => prev.filter((p) => p.group !== group))
  }

  function toggle(group: string, choice: string, single: boolean, max: number) {
    setPicks((prev) => {
      const has = prev.some((p) => p.group === group && p.choice === choice)
      if (single) return [...prev.filter((p) => p.group !== group), { group, choice }]
      if (has) return prev.filter((p) => !(p.group === group && p.choice === choice))
      if (prev.filter((p) => p.group === group).length >= max) return prev
      return [...prev, { group, choice }]
    })
  }

  const options = groups.map((g) => {
    const single = g.maxChoices === 1
    const mine = picks.filter((p) => p.group === g.name)
    return (
      <fieldset key={g.name} className="option-group">
        <legend>
          {g.name}
          <span className="option-group-rule">
            {g.required ? 'Krävs' : 'Valfritt'}
            {!single && `, välj upp till ${g.maxChoices}`}
          </span>
        </legend>
        {single && !g.required && (
          <label className="option-choice">
            <input type="radio" name={`${titleId}-${g.name}`} checked={mine.length === 0} onChange={() => clearGroup(g.name)} />
            <span className="option-choice-name">Inget</span>
          </label>
        )}
        {g.choices.map((c) => {
          const checked = mine.some((p) => p.choice === c.name)
          return (
            <label key={c.name} className="option-choice">
              <input
                type={single ? 'radio' : 'checkbox'}
                name={`${titleId}-${g.name}`}
                checked={checked}
                disabled={!single && !checked && mine.length >= g.maxChoices}
                onChange={() => toggle(g.name, c.name, single, g.maxChoices)}
              />
              <span className="option-choice-name">{c.name}</span>
              {c.price > 0 && <span className="option-choice-price">+{kronor(ore(c.price))}</span>}
            </label>
          )
        })}
      </fieldset>
    )
  })

  return (
    <DishSheet
      open={open}
      name={dish.name}
      description={dish.description}
      imageKey={dish.imageKey}
      imageFocus={dish.imageFocus}
      allergenLine={allergenAnswer(dish)}
      extra={groups.length > 0 && options}
      onClose={onClose}
    >
      {dish.alcohol ? (
        <span className="order-no-pickup">Ej för avhämtning</span>
      ) : (
        <>
          {closed && <p className="dish-sheet-closed" id={reasonId}>{closed}</p>}
          <span className="stepper" role="group" aria-label={`Antal ${dish.name}`}>
            <button type="button" aria-label="Minska antalet" disabled={quantity <= 1} onClick={() => setQuantity(quantity - 1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg>
            </button>
            <span aria-live="polite">{quantity}</span>
            <button type="button" aria-label="Öka antalet" disabled={quantity >= MAX_QUANTITY} onClick={() => setQuantity(quantity + 1)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            </button>
          </span>
          <button
            type="button"
            className="btn-primary dish-sheet-cta"
            disabled={!canOrder || !validPicks(dish, picks)}
            aria-describedby={closed ? reasonId : undefined}
            onClick={() => onSubmit(picks, quantity)}
          >
            {saving ? 'Spara' : 'Lägg till'} · {kronor(total)}
          </button>
        </>
      )}
    </DishSheet>
  )
}
