import type { ReactNode } from 'react'
import { AppProvider, useApp, type Screen } from './store'
import { ActionsScreen } from './screens/Actions'
import { AppsScreen } from './screens/Apps'
import { RepoScreen, SettingsScreen, SignInScreen } from './screens/Account'
import { BuildsScreen } from './screens/Builds'
import { DetailScreen } from './screens/Detail'
import { ReleasesScreen } from './screens/Releases'
import { SourcesScreen } from './screens/Sources'

const TABS: { id: Screen['id']; label: string; icon: ReactNode }[] = [
  { id: 'apps', label: 'Apps', icon: <Glyph d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z" /> },
  { id: 'sources', label: 'Sources', icon: <Glyph d="M12 2 4 6.5v11L12 22l8-4.5v-11z" /> },
  { id: 'builds', label: 'Builds', icon: <Glyph d="M4 6h16v4H4zm0 6h10v6H4z" /> },
  { id: 'actions', label: 'Actions', icon: <Glyph d="M8 5v14l11-7z" /> },
  { id: 'releases', label: 'Releases', icon: <Glyph d="M12 3 5 7v10l7 4 7-4V7zm0 2.2 4.8 2.8L12 10.8 7.2 8z" /> },
]

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}

function Shell() {
  const app = useApp()
  const tab = app.screen.id === 'detail' || app.screen.id === 'signin' || app.screen.id === 'repo' || app.screen.id === 'settings' ? 'apps' : app.screen.id
  const title =
    app.screen.id === 'detail'
      ? 'App'
      : app.screen.id === 'signin'
        ? 'Sign in'
        : app.screen.id === 'repo'
          ? 'Repository'
          : app.screen.id === 'settings'
            ? 'Settings'
            : TABS.find((item) => item.id === app.screen.id)?.label ?? 'AutoBuilds'
  const showNav = app.screen.id !== 'detail' && app.screen.id !== 'signin' && app.screen.id !== 'repo'

  return (
    <div className="shell">
      <header className="bar">
        <div>
          <h1>{title}</h1>
          <p>{app.demo ? 'Sample repository' : app.repo || 'Morphe AutoBuilds'}</p>
        </div>
        <button type="button" className="icon-btn" aria-label="Settings" onClick={() => app.setScreen({ id: 'settings' })}>
          <Glyph d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm8.2 4-1.6.9.2 1.8-1.5 1.1-1.6-.5-1.3 1.3.5 1.6-1.1 1.5-1.8-.2L12 20.2 11.1 21.8l-1.8-.2-1.1-1.5.5-1.6-1.3-1.3-1.6.5L4.2 14.7l.2-1.8L2.8 12l1.6-.9-.2-1.8 1.5-1.1 1.6.5 1.3-1.3L8.1 5.8l1.1-1.5 1.8.2L12 3.8l.9-1.6 1.8.2 1.1 1.5-.5 1.6 1.3 1.3 1.6-.5 1.5 1.1-.2 1.8z" />
        </button>
      </header>
      <main className="content">
        {app.screen.id === 'apps' ? <AppsScreen /> : null}
        {app.screen.id === 'detail' ? <DetailScreen packageName={app.screen.packageName} /> : null}
        {app.screen.id === 'sources' ? <SourcesScreen /> : null}
        {app.screen.id === 'builds' ? <BuildsScreen /> : null}
        {app.screen.id === 'actions' ? <ActionsScreen /> : null}
        {app.screen.id === 'releases' ? <ReleasesScreen /> : null}
        {app.screen.id === 'settings' ? <SettingsScreen /> : null}
        {app.screen.id === 'signin' ? <SignInScreen /> : null}
        {app.screen.id === 'repo' ? <RepoScreen /> : null}
      </main>
      {showNav ? (
        <nav className="nav">
          {TABS.map((item) => (
            <button key={item.id} type="button" className={tab === item.id ? 'on' : ''} onClick={() => app.setScreen({ id: item.id } as Screen)}>
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>
      ) : null}
      {app.notice ? <div className="toast">{app.notice}</div> : null}
    </div>
  )
}

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d={d} />
    </svg>
  )
}
