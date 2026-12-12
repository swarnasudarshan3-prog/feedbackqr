import { setupServer } from 'msw/node'
import { API_BASE_URL } from '@/lib/apiBase'

/**
 * One shared msw server for the whole suite. It starts with NO handlers on purpose:
 * every test registers exactly the endpoints it needs via `server.use(...)`, and
 * `onUnhandledFrame: 'error'` (see setup.ts) turns any forgotten request into a failure
 * so nothing can silently reach the network.
 */
export const server = setupServer()

/** Same base the app uses (`VITE_API_URL` is empty in tests, so paths are relative). */
export const API = API_BASE_URL
