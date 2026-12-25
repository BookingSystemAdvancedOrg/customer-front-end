import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@booqy/brand'
import { Plate } from '../../shared/Plate'
import { DishSheet } from '../../shared/DishSheet'
import { useMenuList } from './useMenuList'
import { useSite } from '../../shared/SiteContext'
import { allergenAnswer, allergenText, formatPrice, lacksAllergenAnswer, groupByCategory, menuImagePosition, menuImageUrl } from './menuApi'
import type { MenuCategory, PublicMenuItem } from './menuApi'
import { SkelDishes } from '../../shared/Skeleton'
import { availabilityLabels } from '../../shared/locationApi'

/**
 * Hela menyn som tallrikar sedda ovanifrån: alla kategorier i en lång lista
 * med en klistrig kategorirad som hoppar dit och visar var man är. Sajten
 * lägger sin egen hero ovanför (se site-template:s MenyPage).
 *
 * Visar alla aktiva rätter, även utanför sina serveringstider: menyn går bara
 * att läsa (ingen beställning), och en lördagsgäst ska se vad lunchen är.
 */
export function Menu({ hideHeading = false }: {
  /** Rubriken finns redan ovanför på sidan: ingen egen "Meny". */
  hideHeading?: boolean
} = {}) {
  const { configured, loading, error, retry, items, categories } = useMenuList({ includeUnavailable: true })
  const { config, location } = useSite()
  const canOrder = Boolean(config.tenant.features.ordering && location.ordering?.pickup)
  const headingId = useId()
  const groups = groupByCategory(items, categories)
  const [active, setActive] = useState<MenuCategory | null>(null)
  const sectionRefs = useRef(new Map<MenuCategory, HTMLElement>())
  const [open, setOpen] = useState<PublicMenuItem | null>(null)
  // Rutan behåller sin rätt medan den spelar utgången.
  const [held, setHeld] = useState<PublicMenuItem | null>(null)
  if (open && open !== held) setHeld(open)
  const shown = open ?? held

  // Kategoriraden markerar den kategori man scrollat till.
  useEffect(() => {
    if (!groups.length || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (top) setActive(top.target.getAttribute('data-category') as MenuCategory)
      },
      { rootMargin: '-35% 0px -55% 0px' },
    )
    sectionRefs.current.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [groups.length])

  function jump(category: MenuCategory) {
    setActive(category)
    sectionRefs.current.get(category)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <section className="menu" aria-labelledby={hideHeading ? undefined : headingId}>
      {!hideHeading && <h2 id={headingId} className="menu-heading">Meny</h2>}

      {!configured && (
        <p className="notice" role="status">
          Menyn är inte tillgänglig just nu - titta gärna förbi lite senare.
        </p>
      )}
      {error && (
        <div className="notice error notice--stack" role="alert">
          <p>{error}</p>
          <Button variant="secondary" onClick={retry}>Försök igen</Button>
        </div>
      )}
      {loading && !error && <SkelDishes />}
      {!loading && !error && configured && groups.length === 0 && (
        <p className="notice" role="status">Menyn är tom just nu.</p>
      )}

      {lacksAllergenAnswer(items) && <p className="allergy-line">Allergi? Fråga oss.</p>}

      {groups.length > 1 && (
        <nav className="chip-rail" aria-label="Kategorier">
          {groups.map((g) => (
            <button
              key={g.category}
              type="button"
              className={`chip${(active ?? groups[0].category) === g.category ? ' is-active' : ''}`}
              aria-current={(active ?? groups[0].category) === g.category ? 'true' : undefined}
              onClick={() => jump(g.category)}
            >
              {g.label}
              <span className="chip-count">{g.items.length}</span>
            </button>
          ))}
        </nav>
      )}

      {groups.map((group) => {
        const category = categories.find((c) => c.categoryId === group.category)
        const hours = availabilityLabels(category?.availability)
        return (
          <section
            key={group.category}
            className="menu-section"
            data-category={group.category}
            aria-labelledby={`cat-${group.category}`}
            ref={(el) => {
              if (el) sectionRefs.current.set(group.category, el)
              else sectionRefs.current.delete(group.category)
            }}
          >
            <h3 id={`cat-${group.category}`} className="menu-section-title">{group.label}</h3>
            {category?.description && <p className="menu-section-note">{category.description}</p>}
            {hours.length > 0 && (
              <p className="menu-section-hours">
                {hours.map((line) => <span key={line}>{line}</span>)}
              </p>
            )}
            <ul className="dish-list">
              {group.items.map((dish) => {
                // Rättens egna tider, bara när de skiljer sig från kategorins ovanför.
                const own = availabilityLabels(dish.availability)
                const ownHours = own.join() === hours.join() ? [] : own
                return (
                  <li className="dish dish--sheet" key={dish.menuItemId}>
                    <Plate src={menuImageUrl(dish.imageKey)} position={menuImagePosition(dish.imageFocus)} name={dish.name} />
                    <div className="dish-text">
                      <h4 className="dish-name" translate="no">
                        <button type="button" className="dish-open" aria-haspopup="dialog" onClick={() => setOpen(dish)}>
                          {dish.name}
                        </button>
                      </h4>
                      {dish.description && <p className="dish-desc">{dish.description}</p>}
                      {allergenText(dish.allergens) && <p className="dish-allergens">{allergenText(dish.allergens)}</p>}
                      {ownHours.length > 0 && (
                        <p className="menu-section-hours">
                          {ownHours.map((line) => <span key={line}>{line}</span>)}
                        </p>
                      )}
                    </div>
                    <span className="dish-price">{formatPrice(dish.price)}</span>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}

      {shown && (
        <DishSheet
          key={shown.menuItemId}
          open={open !== null}
          name={shown.name}
          description={shown.description}
          imageKey={shown.imageKey}
          imageFocus={shown.imageFocus}
          allergens={shown.allergens}
          allergenLine={allergenAnswer(shown)}
          priceText={formatPrice(shown.price)}
          onClose={() => setOpen(null)}
        >
          {canOrder && shown.availableNow !== false && !shown.alcohol && (
            <Link className="btn-primary dish-sheet-cta" to={`/bestall?ratt=${encodeURIComponent(shown.menuItemId)}`}>
              Beställ
            </Link>
          )}
        </DishSheet>
      )}

      <p className="menu-allergy">
        Allergier eller kostavvikelser? Fråga personalen, så hjälper vi dig att hitta rätt.
      </p>
    </section>
  )
}
