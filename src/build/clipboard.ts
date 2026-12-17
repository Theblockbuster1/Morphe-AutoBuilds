import { registerPlugin } from '@capacitor/core'

interface ClipboardPlugin {
  write(options: { text: string }): Promise<void>
}

async function writeInPage(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // The sign-in request used up the tap. The selection path can still work.
    }
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '0'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.focus()
  area.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(area)
  if (!ok) throw new Error('Could not access the clipboard.')
}

const web: ClipboardPlugin = {
  write({ text }) {
    return writeInPage(text)
  },
}

const Clipboard = registerPlugin<ClipboardPlugin>('Clipboard', { web })

export function copiedToClipboardMessage(code: string): string {
  return `${code} was copied to the clipboard.`
}

export function copyText(text: string): Promise<void> {
  return Clipboard.write({ text })
}
