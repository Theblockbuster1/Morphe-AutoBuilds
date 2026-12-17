import { describe, expect, it } from 'vitest'
import { copiedToClipboardMessage } from './clipboard'

describe('oauth clipboard toast', () => {
  it('names the code that was copied', () => {
    expect(copiedToClipboardMessage('6F32-0E1F')).toBe('6F32-0E1F was copied to the clipboard.')
  })
})
