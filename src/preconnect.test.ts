// @vitest-environment node
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import viteConfig from '../vite.config'

/** index.html genom byggets HTML-steg. */
type HtmlPlugin = { apply?: string; transformIndexHtml?: unknown }

function builtHtml(api: string, images: string): string {
  vi.stubEnv('VITE_API_BASE_URL', api)
  vi.stubEnv('VITE_MENU_IMAGE_BASE_URL', images)
  const config = (viteConfig as unknown as (env: { mode: string; command: string }) => { plugins: unknown[] })({
    mode: 'production',
    command: 'build',
  })
  let html = readFileSync('index.html', 'utf8')
  for (const plugin of config.plugins.flat() as HtmlPlugin[]) {
    if (plugin.apply !== 'serve' && typeof plugin.transformIndexHtml === 'function') {
      // React-pluginets steg svarar inte med HTML i ett bygge.
      const out = (plugin.transformIndexHtml as (h: string) => unknown)(html)
      if (typeof out === 'string') html = out
    }
  }
  return html
}

afterEach(() => vi.unstubAllEnvs())

describe('preconnect', () => {
  it('öppnar anslutningen till API:t (med crossorigin) och bilderna (utan)', () => {
    const html = builtHtml('https://api.example.se/v1', 'https://img.example.se')
    expect(html).toContain('<link rel="preconnect" href="https://api.example.se" crossorigin />')
    expect(html).toContain('<link rel="preconnect" href="https://img.example.se" />')
  })

  it('gör inget utan en riktig API-adress', () => {
    const html = builtHtml('', '')
    expect(html).not.toContain('preconnect')
    expect(html).toContain('https://*.execute-api.eu-north-1.amazonaws.com')
  })
})
