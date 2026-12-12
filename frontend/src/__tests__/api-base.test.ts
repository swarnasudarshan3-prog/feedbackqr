import { buildApiBase, normalizeApiOrigin } from '@/lib/apiBase'

describe('API base URL', () => {
  it('is a relative /api/v1 when VITE_API_URL is undefined', () => {
    expect(buildApiBase(normalizeApiOrigin(undefined))).toBe('/api/v1')
  })

  it('is a relative /api/v1 when VITE_API_URL is empty or whitespace', () => {
    expect(buildApiBase(normalizeApiOrigin(''))).toBe('/api/v1')
    expect(buildApiBase(normalizeApiOrigin('   '))).toBe('/api/v1')
  })

  it('strips trailing slashes', () => {
    expect(buildApiBase(normalizeApiOrigin('https://api.example.com/'))).toBe('https://api.example.com/api/v1')
    expect(buildApiBase(normalizeApiOrigin('https://api.example.com///'))).toBe('https://api.example.com/api/v1')
  })

  it('keeps an absolute URL (with port) as the origin', () => {
    expect(buildApiBase(normalizeApiOrigin('http://localhost:8000'))).toBe('http://localhost:8000/api/v1')
  })

  it('never contains the string "undefined"', () => {
    expect(buildApiBase(normalizeApiOrigin(undefined))).not.toContain('undefined')
  })
})
