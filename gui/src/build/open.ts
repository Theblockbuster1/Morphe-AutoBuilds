import { Capacitor } from '@capacitor/core'

/** Opens an https page in the system browser. The app stays where it is. */
export function openExternal(url: string) {
  if (Capacitor.isNativePlatform()) {
    window.location.assign(url)
    return
  }
  window.open(url, '_blank', 'noopener')
}
