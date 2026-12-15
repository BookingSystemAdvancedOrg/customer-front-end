import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createBrowserRouter } from 'react-router-dom'
import { ScrollToTop } from './shared/ScrollToTop'
import { SiteProvider, configureSiteKit, installSound } from '@booqy/site-kit'
import { installLiquidGlass } from '@booqy/brand'
import { GLASS_REGISTRY } from './shared/glass'
import { installGlide } from './shared/glide'
import { installFlowMotion } from './shared/flowMotion'
import { installRollNumbers } from './shared/rollNumbers'
import { startUpdateNotice } from './shared/updateNotice'
import sansUrl from './assets/fonts/plus-jakarta-sans-latin.woff2?url'
import martianUrl from './assets/fonts/martian-mono.woff2?url'
import App from './App'
import '@booqy/brand/styles.css'
import '@booqy/site-kit/styles.css'
import './index.css'
import './site.css'
// Rörelsens tokens och regler; före booqy-look.css, som ska vara sist (cursor.test.ts).
import './motion.css'
import './booqy-look.css'

configureSiteKit({
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL as string | undefined,
  devTenantSlug: import.meta.env.VITE_DEV_TENANT_SLUG as string | undefined,
  menuImageBaseUrl: import.meta.env.VITE_MENU_IMAGE_BASE_URL as string | undefined,
  // Stripes fält i samma typsnitt som sajten (booqy-look.css)
  paymentFonts: { sans: sansUrl, sansFamily: 'Plus Jakarta Sans', mono: martianUrl },
})

installSound()
installGlide()
installFlowMotion()
installRollNumbers()
// Riktigt glas på sajtens ytor (ingen oskärpa): registret i shared/glass.ts.
installLiquidGlass({ registry: GLASS_REGISTRY, watch: ['data-glide'] })
// "Ny version finns" efter en deploy (bara i bygget, inte i npm run dev).
if (import.meta.env.PROD) startUpdateNotice()

// En datarouter (inte BrowserRouter) så att länkarnas viewTransition gäller:
// sidbytena går genom View Transitions (motion.css). Sidorna själva står
// som förut i App (<Routes>) under en enda splat-route.
const router = createBrowserRouter([
  {
    path: '*',
    element: (
      <SiteProvider>
        <ScrollToTop />
        <App />
      </SiteProvider>
    ),
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
