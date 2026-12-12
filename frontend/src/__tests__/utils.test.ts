import { cn } from '@/lib/utils'

describe('cn', () => {
  it('merges class names and resolves tailwind conflicts', () => {
    expect(cn('px-2', 'px-4', Math.random() > 2 && 'hidden', 'text-sm')).toBe('px-4 text-sm')
  })
})
