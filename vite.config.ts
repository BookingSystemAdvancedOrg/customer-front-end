/// <reference types="vitest/config" />
import { defaultClientConditions, defaultServerConditions, defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
// Origin för en riktig https-adress, annars tomt.
function httpsOrigin(url: string): string {
  try {
    return /^https:\/\//.test(url) ? new URL(url).origin : ''
  } catch {
    return ''
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = env.VITE_API_BASE_URL ?? ''
  // I dev proxas API-anropen genom dev-servern (samma origin) i stället för
  // att webbläsaren pratar direkt med API Gateway - samma mönster som
  // admin-front-end. Bygget påverkas inte: där används VITE_API_BASE_URL
  // från .env / project.env som vanligt.
  const useDevProxy = mode === 'development' && /^https?:/.test(apiTarget)

  return {
    plugins: [
      react(),
      {
        // CSP:ns connect-src får API:ts origin från bygget (VITE_API_BASE_URL)
        // i stället för ett hårdkodat wildcard - fungerar även med en egen
        // API-domän i prod.
        name: 'csp-api-origin',
        transformIndexHtml(html) {
          const api = httpsOrigin(apiTarget)
          const images = httpsOrigin(env.VITE_MENU_IMAGE_BASE_URL ?? '')
          // Anslutningarna öppnas redan medan skripten hämtas: API:t anropas med
          // CORS (crossorigin), bilderna hämtas av vanliga <img>.
          const links =
            (api ? `<link rel="preconnect" href="${api}" crossorigin />\n    ` : '') +
            (images ? `<link rel="preconnect" href="${images}" />\n    ` : '')
          return html
            .replaceAll('%API_ORIGIN%', api || 'https://*.execute-api.eu-north-1.amazonaws.com')
            .replace('<title>', `${links}<title>`)
        },
      },
      {
        // CSP:n i index.html är skriven för den byggda sajten. Vites dev-läge
        // behöver inline-skript (React refresh-preamble) och blob-workers som
        // den policyn med rätta förbjuder, så i dev tas meta-taggen bort.
        // Bygget (npm run build) behåller den strikta policyn orörd.
        name: 'strip-csp-in-dev',
        apply: 'serve',
        transformIndexHtml(html) {
          return html.replace(
            /\s*<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/,
            '',
          )
        },
      },
    ],
    // @booqy/site-kit är en npm-workspace i packages/site-kit: sajten läser
    // dess källkod direkt (villkoret @booqy/source i paketets exports), så
    // dev-servern, testerna och bygget ser ändringar i paketet utan att det
    // byggs först. Ett publicerat paket läses från dist/ som vanligt.
    resolve: { conditions: ['@booqy/source', ...defaultClientConditions] },
    ssr: { resolve: { conditions: ['@booqy/source', ...defaultServerConditions] } },
    cacheDir: mode === 'test' ? 'node_modules/.vitest' : 'node_modules/.vite',
    define: useDevProxy
      ? { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('/api') }
      : {},
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.{ts,tsx}'],
      setupFiles: './src/test/setup.ts',
      globals: true,
      env: { VITE_API_BASE_URL: 'https://api.test' },
    },
    server: {
      // 7070 är admin-appens port på den här datorn - kundappen kör 7071 så
      // att båda kan vara igång samtidigt. strictPort så att dev-servern inte
      // tyst byter port.
      port: 7071,
      strictPort: true,
      proxy: useDevProxy
        ? {
            '/api': {
              target: apiTarget,
              changeOrigin: true,
              rewrite: (path) => path.replace(/^\/api/, ''),
            },
          }
        : undefined,
    },
  }
})
