// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GLASS_REGISTRY } from './shared/glass'

const look = readFileSync(new URL('./booqy-look.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rules = [...look.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector, body }))

/** Every selector in the glass registry, as one text. */
const registered = JSON.stringify(GLASS_REGISTRY)

describe('white paper is never glass', () => {
  it.each(['.offer-ticket'])('%s has no lens and no glass background', (name) => {
    expect(registered).not.toContain(name)
    const glass = rules.filter((r) => r.selector.includes(name) && /background(-color)?:[^;]*--glass/.test(r.body))
    expect(glass).toEqual([])
  })
})
