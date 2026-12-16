import { useState } from 'react'
import { UPSTREAM_REPO } from '../model'
import { useApp } from '../store'

export function SignInScreen() {
  const app = useApp()
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function submitToken() {
    setError(null)
    try {
      await app.signInWithToken(token)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed')
    }
  }

  async function device() {
    setError(null)
    try {
      await app.beginDevice()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Device sign-in failed')
    }
  }

  return (
    <div className="page">
      <button type="button" className="back" onClick={() => app.setScreen({ id: 'apps' })}>
        Back
      </button>
      <h2>Sign in with GitHub</h2>
      <p className="lede">The token needs the repo, workflow, and read:user scopes so the app can commit the build configuration and start Actions.</p>
      <label className="field">
        OAuth client id
        <input value={app.clientId} placeholder="Public client id for device sign-in" onChange={(event) => app.setClientId(event.target.value)} />
      </label>
      {app.device ? (
        <div className="card">
          <p>Enter this code on GitHub:</p>
          <p className="code">{app.device.userCode}</p>
          <a href={app.device.verificationUri} target="_blank" rel="noreferrer">
            {app.device.verificationUri}
          </a>
          <button type="button" className="btn" onClick={app.cancelDevice}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className="btn primary" disabled={app.busy} onClick={() => void device()}>
          Sign in with a device code
        </button>
      )}
      <label className="field">
        Personal access token
        <input type="password" value={token} autoComplete="off" placeholder="github_pat_… or ghp_…" onChange={(event) => setToken(event.target.value)} />
      </label>
      <button type="button" className="btn" disabled={app.busy} onClick={() => void submitToken()}>
        Use token
      </button>
      {error ? <p className="banner error">{error}</p> : null}
      <button type="button" className="btn ghost wide" onClick={app.useDemo}>
        Try the sample repository
      </button>
    </div>
  )
}

export function RepoScreen() {
  const app = useApp()
  const [query, setQuery] = useState('')
  const visible = app.repos.filter((repo) => repo.fullName.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="page">
      <button type="button" className="back" onClick={() => app.setScreen({ id: 'apps' })}>
        Back
      </button>
      <h2>Choose a repository</h2>
      <p className="lede">Commits go to the default branch, which is the branch the workflows check out.</p>
      {app.sync ? <p className="banner">Reading repository… {app.sync.done}/{app.sync.total || '…'}</p> : null}
      {app.syncError ? <p className="banner error">{app.syncError}</p> : null}
      <button type="button" className="btn primary" disabled={app.busy} onClick={() => void app.forkRepo()}>
        Fork {UPSTREAM_REPO}
      </button>
      <input className="search" value={query} placeholder="Filter your repositories" onChange={(event) => setQuery(event.target.value)} />
      {visible.map((repo) => (
        <button key={repo.fullName} type="button" className="repo" disabled={app.busy} onClick={() => void app.selectRepo(repo.fullName)}>
          <strong>{repo.fullName}</strong>
          <span className="muted">{repo.isPrivate ? 'Private' : 'Public'} · {repo.defaultBranch}</span>
        </button>
      ))}
      {app.repos.length === 0 ? <p className="muted">No repositories were returned for this account.</p> : null}
    </div>
  )
}

export function SettingsScreen() {
  const app = useApp()
  return (
    <div className="page">
      <h2>Settings</h2>
      {app.session ? (
        <p className="lede">
          Signed in as {app.session.login}
          {app.repo ? ` · ${app.repo}` : ''}
        </p>
      ) : app.demo ? (
        <p className="lede">Previewing the sample repository.</p>
      ) : (
        <p className="lede">Not signed in.</p>
      )}
      <button type="button" className="btn" onClick={() => app.setScreen({ id: 'signin' })}>
        {app.session ? 'Switch account' : 'Sign in'}
      </button>
      {app.session ? (
        <button type="button" className="btn" onClick={() => app.setScreen({ id: 'repo' })}>
          Switch repository
        </button>
      ) : null}
      <button type="button" className="btn" onClick={() => void app.refreshIndexes()} disabled={app.loadingRegistry}>
        {app.loadingRegistry ? 'Refreshing indexes…' : 'Refresh patch indexes'}
      </button>
      {app.registry ? <p className="muted">Indexes fetched {new Date(app.registry.fetchedAt).toLocaleString('en-GB', { timeZone: 'Europe/London' })} London</p> : null}
      {app.registryError ? <p className="banner error">{app.registryError}</p> : null}
      <button type="button" className="btn ghost" onClick={() => void app.signOut()}>
        Sign out
      </button>
    </div>
  )
}
