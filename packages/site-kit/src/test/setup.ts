import '@testing-library/jest-dom/vitest'
import { configure, getConfig } from '@testing-library/react'
import { configureSiteKit } from '../config'

configureSiteKit({
  apiBaseUrl: 'https://api.test',
  paymentFonts: { sans: '/assets/archivo.woff2', mono: '/assets/martian-mono.woff2' },
})

// On a loaded machine React yields between painting and running effects, and
// findBy/waitFor/user-event can hand back control in that gap: the test sees
// the new screen before its effects ran. React's scheduler queues on
// setImmediate, so let it run a few turns before the test goes on.
// The real setImmediate is kept, so fake timers do not stop it.
const immediate = globalThis.setImmediate
const { asyncWrapper } = getConfig()
configure({
  asyncWrapper: (cb) =>
    asyncWrapper(async () => {
      const result = await cb()
      for (let turn = 0; turn < 10; turn++) await new Promise<void>((resolve) => immediate(() => resolve()))
      return result
    }),
})

// jsdom has no ResizeObserver (the header measures its height with it).
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  ;(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver = ResizeObserverStub
}
