import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { clearAccessToken } from '@/lib/tokenStore'
import { server } from './server'

/*
 * ---- recharts in jsdom ------------------------------------------------------------
 * jsdom has no layout, so recharts' <ResponsiveContainer> measures 0x0 and renders
 * nothing. We replace ONLY the container with a fixed 800x300 box that injects
 * width/height into its chart child. Everything else (LineChart, Line, Pie, Bar, axes)
 * is the real recharts, so tests can still assert that series/paths/slices are drawn
 * from the data we pass in. Real pixel layout stays untestable here.
 */
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children?: ReactNode }) =>
      isValidElement(children)
        ? cloneElement(children as ReactElement<{ width?: number; height?: number }>, {
            width: 800,
            height: 300,
          })
        : null,
  }
})

/* ---- browser APIs jsdom does not implement ---------------------------------------- */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub)

Element.prototype.scrollIntoView = vi.fn()
window.scrollTo = vi.fn()
window.print = vi.fn()

let objectUrlCounter = 0
URL.createObjectURL = vi.fn(() => `blob:mock/${(objectUrlCounter += 1)}`)
URL.revokeObjectURL = vi.fn()

if (!window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
}

/* ---- msw lifecycle ----------------------------------------------------------------- */
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  cleanup()
  clearAccessToken() // the in-memory access token must not leak between tests
  server.resetHandlers()
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  // unstubAllGlobals also drops the ResizeObserver stub; put it back for the next test.
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})
afterAll(() => server.close())
