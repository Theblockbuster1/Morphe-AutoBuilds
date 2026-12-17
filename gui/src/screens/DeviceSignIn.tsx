import { useEffect } from 'react'
import { Capacitor } from '@capacitor/core'
import { openExternal } from '@/build/open'
import { Button } from '@/ui/primitives'

export function DeviceSignIn({ code, url }: { code: string; url: string }) {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    openExternal(url)
  }, [code, url])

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
