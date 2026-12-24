import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(__dirname, 'styles/liquid-glass.css'), 'utf8')

describe('no colour fringe on glass', () => {
  it('keeps the red and blue passes within a hair of green in every variant', () => {
    const values = [...css.matchAll(/--lg-chroma:\s*([\d.]+)/g)].map((m) => Number(m[1]))
    expect(values.length).toBeGreaterThan(0)
    expect(Math.max(...values)).toBeLessThanOrEqual(0.02)
  })

  it('draws the flat rim with neutral light only', () => {
    const rims = [...css.matchAll(/--lg-chroma-rim:([^;]+);/g)].map((m) => m[1].trim())
    expect(rims).toEqual(['inset 0 1px 0 0 rgb(255 255 255 / 0.55)', 'inset 0 1px 0 0 rgb(255 255 255 / 0.14)'])
  })
})
