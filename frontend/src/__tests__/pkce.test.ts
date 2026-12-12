import {
  OAUTH_PKCE_KEY,
  base64UrlEncode,
  clearPkceSession,
  computeCodeChallenge,
  createPkceChallenge,
  randomBase64Url,
  storePkceSession,
  takePkceSession,
} from '@/lib/pkce'

const BASE64URL = /^[A-Za-z0-9_-]+$/

describe('base64UrlEncode', () => {
  it('uses the URL-safe alphabet and no padding', () => {
    // 0xfb 0xff 0xfe encodes to "+//+" in standard base64 -> "-__-" in base64url
    expect(base64UrlEncode(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-')
    // 1 and 2 byte inputs would be padded with = / == in standard base64
    expect(base64UrlEncode(new Uint8Array([0x66]))).toBe('Zg')
    expect(base64UrlEncode(new Uint8Array([0x66, 0x6f]))).toBe('Zm8')
    expect(base64UrlEncode(new Uint8Array([]))).toBe('')
  })
})

describe('randomBase64Url', () => {
  it('gives 43 URL-safe characters for 32 bytes (no padding)', () => {
    for (let i = 0; i < 50; i += 1) {
      const v = randomBase64Url(32)
      expect(v).toHaveLength(43)
      expect(v).toMatch(BASE64URL)
    }
  })

  it('is unique across calls', () => {
    const values = new Set(Array.from({ length: 200 }, () => randomBase64Url()))
    expect(values.size).toBe(200)
  })

  it('draws from crypto.getRandomValues', () => {
    const spy = vi.spyOn(crypto, 'getRandomValues')
    randomBase64Url()
    expect(spy).toHaveBeenCalledOnce()
  })
})

describe('computeCodeChallenge', () => {
  it('matches the RFC 7636 appendix B test vector', async () => {
    expect(await computeCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    )
  })

  it('is 43 chars, deterministic and input-sensitive', async () => {
    const a = await computeCodeChallenge('verifier-a')
    expect(a).toHaveLength(43)
    expect(a).toMatch(BASE64URL)
    expect(await computeCodeChallenge('verifier-a')).toBe(a)
    expect(await computeCodeChallenge('verifier-b')).not.toBe(a)
  })
})

describe('createPkceChallenge', () => {
  it('returns independent nonce and verifier plus the matching challenge', async () => {
    const c = await createPkceChallenge()
    expect(c.nonce).toHaveLength(43)
    expect(c.code_verifier).toHaveLength(43)
    expect(c.nonce).toMatch(BASE64URL)
    expect(c.code_verifier).toMatch(BASE64URL)
    expect(c.nonce).not.toBe(c.code_verifier)
    expect(c.code_challenge).toBe(await computeCodeChallenge(c.code_verifier))
  })

  it('never reuses values between flows', async () => {
    const [a, b] = [await createPkceChallenge(), await createPkceChallenge()]
    expect(a.nonce).not.toBe(b.nonce)
    expect(a.code_verifier).not.toBe(b.code_verifier)
  })
})

describe('sessionStorage handling', () => {
  it('stores nonce and verifier (only those) under one key', () => {
    storePkceSession({ nonce: 'n', code_verifier: 'v' })
    expect(JSON.parse(sessionStorage.getItem(OAUTH_PKCE_KEY) ?? '')).toEqual({ nonce: 'n', code_verifier: 'v' })
  })

  it('takePkceSession returns the value once and removes it (single use)', () => {
    storePkceSession({ nonce: 'n', code_verifier: 'v' })
    expect(takePkceSession()).toEqual({ nonce: 'n', code_verifier: 'v' })
    expect(sessionStorage.getItem(OAUTH_PKCE_KEY)).toBeNull()
    expect(takePkceSession()).toBeNull()
  })

  it.each([
    ['not JSON', '{oops'],
    ['wrong shape', JSON.stringify({ nonce: 'n' })],
    ['empty strings', JSON.stringify({ nonce: '', code_verifier: '' })],
    ['a JSON null', 'null'],
  ])('returns null for %s and still removes it', (_name, raw) => {
    sessionStorage.setItem(OAUTH_PKCE_KEY, raw)
    expect(takePkceSession()).toBeNull()
    expect(sessionStorage.getItem(OAUTH_PKCE_KEY)).toBeNull()
  })

  it('clearPkceSession removes the key', () => {
    storePkceSession({ nonce: 'n', code_verifier: 'v' })
    clearPkceSession()
    expect(sessionStorage.getItem(OAUTH_PKCE_KEY)).toBeNull()
  })
})
