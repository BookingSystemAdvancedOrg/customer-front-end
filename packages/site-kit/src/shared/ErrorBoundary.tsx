import { Component } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Button } from '@booqy/brand'

interface Props {
  children: ReactNode
  /** En del av en sida: texten i en liten ruta på dess plats. Utan text gäller det hela sidan. */
  message?: string
}

/**
 * Runt varje Suspense: en bit av sajten som inte går att hämta (en flik från
 * före en ny version) ger ett besked och "Ladda om" i stället för en tom sida.
 * Sidan laddas aldrig om av sig själv. Går gästen till en annan sida visas den
 * som vanligt.
 */
export function ErrorBoundary(props: Props) {
  const { pathname } = useLocation()
  return <Boundary {...props} pathname={pathname} />
}

class Boundary extends Component<Props & { pathname: string }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidUpdate(prev: { pathname: string }, before: { failed: boolean }) {
    // Bara ett fel som redan visades: felet kan höra till sidan gästen just kom till.
    if (before.failed && this.state.failed && prev.pathname !== this.props.pathname) this.setState({ failed: false })
  }

  render() {
    if (!this.state.failed) return this.props.children
    const { message } = this.props
    const reload = (
      <Button variant="primary" size={message ? 'sm' : 'md'} onClick={() => window.location.reload()}>Ladda om</Button>
    )
    if (message) {
      return (
        <div className="notice error notice--stack" role="alert">
          <p>{message}</p>
          <span data-bq-theme="restaurant">{reload}</span>
        </div>
      )
    }
    return (
      <section className="page-hero page-prose">
        <div role="alert">
          <h1>Sidan kunde inte visas</h1>
          <p>Ladda om sidan och försök igen.</p>
        </div>
        <div className="home-hero-actions" data-bq-theme="restaurant">{reload}</div>
      </section>
    )
  }
}
