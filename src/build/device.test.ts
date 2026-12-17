import { describe, expect, it } from 'vitest'
import { deviceSignInUrl } from './device'

describe('device sign-in link', () => {
  it('keeps a complete url and otherwise adds the code', () => {
    expect(deviceSignInUrl('https://gitlab.com/oauth/device', 'ABC', 'https://gitlab.com/oauth/device?user_code=ABC')).toBe(
      'https://gitlab.com/oauth/device?user_code=ABC',
    )
    expect(deviceSignInUrl('https://github.com/login/device', '6F32-0E1F')).toBe(
      'https://github.com/login/device?user_code=6F32-0E1F',
    )
  })
})
