import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import type { Destination } from './layout'

interface NavigationValue {
  destination: Destination
  setDestination: (destination: Destination) => void
  /** Package the Apps tab should open. Cleared once that screen has handled it. */
  focusPackage: string | null
  openApp: (packageName: string) => void
  clearFocus: () => void
}

const NavigationContext = createContext<NavigationValue | null>(null)

export function NavigationProvider({ children }: { children: ReactNode }) {
  const [destination, setDestination] = useState<Destination>('apps')
  const [focusPackage, setFocusPackage] = useState<string | null>(null)

  const openApp = useCallback((packageName: string) => {
    const trimmed = packageName.trim()
    setDestination('apps')
    setFocusPackage(trimmed || null)
  }, [])

  const clearFocus = useCallback(() => setFocusPackage(null), [])

  const value = useMemo(
    () => ({ destination, setDestination, focusPackage, openApp, clearFocus }),
    [destination, focusPackage, openApp, clearFocus],
  )

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>
}

export function useNavigation(): NavigationValue {
  const context = useContext(NavigationContext)
  if (!context) throw new Error('useNavigation must be used inside <NavigationProvider>')
  return context
}
