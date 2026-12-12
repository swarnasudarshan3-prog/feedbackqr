/** Normalises VITE_API_URL: undefined/empty -> '' (same origin); strips trailing slashes. */
export function normalizeApiOrigin(raw: string | undefined | null): string {
  return (raw ?? '').trim().replace(/\/+$/, '')
}

export const API_ORIGIN = normalizeApiOrigin(import.meta.env.VITE_API_URL)

/** Always `/api/v1` (relative) or `<origin>/api/v1`; never contains "undefined". */
export function buildApiBase(origin: string): string {
  return `${origin}/api/v1`
}

export const API_BASE_URL = buildApiBase(API_ORIGIN)
