import { useEffect } from 'react'
import { Capacitor } from '@capacitor/core'
import { copiedToClipboardMessage, copyText } from '@/build/clipboard'
import { openExternal } from '@/build/open'
import { log } from '@/diagnostics/logger'
import { Button, useSnackbar } from '@/ui/primitives'

/** Long enough to read the toast before the sign-in page covers the app. */
const OPEN_AFTER_COPY_MS = 900

export function DeviceSignIn({ code, url }: { code: string; url: string }) {
  const { show } = useSnackbar()

  useEffect(() => {
    let cancelled = false
    let openTimer: number | undefined

    void (async () => {
      try {
        await copyText(code)
        if (cancelled) return
        show({ message: copiedToClipboardMessage(code) })
      } catch (error) {
        log.warn('ui', 'Clipboard write failed', error)
        if (cancelled) return
        show({ message: 'Could not access the clipboard.' })
      }
      if (!Capacitor.isNativePlatform() || cancelled) return
      openTimer = window.setTimeout(() => {
        if (!cancelled) openExternal(url)
      }, OPEN_AFTER_COPY_MS)
    })()

    return () => {
      cancelled = true
      if (openTimer !== undefined) window.clearTimeout(openTimer)
    }
  }, [code, url, show])

  const open = () => openExternal(url)

  return (
    <div className="flex flex-col gap-2">
      <p className="md-body-medium text-on-surface">
        Enter <strong>{code}</strong> on the sign-in page.
      </p>
      <Button type="button" icon="open-in-new" onClick={open}>
        Open sign-in page
      </Button>
      <a
        href={url}
        className="md-body-small break-all text-primary underline"
        onClick={(event) => {
          event.preventDefault()
          open()
        }}
      >
        {url}
      </a>
    </div>
  )
}
