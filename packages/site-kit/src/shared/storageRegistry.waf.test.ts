import { describe, expect, it } from 'vitest'
import { STORAGE_REGISTRY } from './storageRegistry'

// challenge.js laddas redan av configureBotCheck (botCheck.ts), så cookien
// sätts vid sidladdningen och inte först när ett formulär skickas.
describe('aws-waf-token in the storage registry', () => {
  it('says the cookie is set when the site loads and renewed while the page is open', () => {
    const entry = STORAGE_REGISTRY.find((e) => e.name === 'aws-waf-token')
    expect(entry?.purpose).toContain('Sätts när webbplatsen laddas och förnyas medan sidan är öppen.')
    expect(entry?.purpose).not.toMatch(/bara när ett formulär skickas/)
  })
})
