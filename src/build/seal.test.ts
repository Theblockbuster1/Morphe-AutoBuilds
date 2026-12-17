import { describe, expect, it } from 'vitest'
import { seal } from './seal'

describe('seal', () => {
  it('prepends a 32-byte key to a NaCl box', () => {
    const message = new TextEncoder().encode('gitlab-token')
    const recipient = new Uint8Array(32).map((_, index) => index + 1)
    const sealed = seal(message, recipient)
    expect(sealed.length).toBe(message.length + 48)
    expect(seal(message, recipient)).not.toEqual(sealed)
  })
})
