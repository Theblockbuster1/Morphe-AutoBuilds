import { useState } from 'react'
import { overrideSummary } from '../config'
import { useApp } from '../store'
import { Dialog, Empty } from '../ui'

export function BuildsScreen() {
  const app = useApp()
  const [confirm, setConfirm] = useState(false)

  if (!app.snapshot) {
    return (
      <div className="page">
        <Empty title="No repository yet" body="Sign in with GitHub, or open the sample repository, to edit an auto-build configuration." />
        <div className="btn-row">
          <button type="button" className="btn primary" onClick={() => app.setScreen({ id: 'signin' })}>
            Sign in
          </button>
          <button type="button" className="btn" onClick={app.useDemo}>
            Try the sample repository
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="page">
      {app.demo ? <p className="banner">Sample repository. Push stores the commit on this device only.</p> : null}
      {app.sync ? <p className="banner">Reading repository… {app.sync.done}/{app.sync.total || '…'}</p> : null}
      {app.syncError ? <p className="banner error">{app.syncError}</p> : null}
      <div className="row-between">
        <p className="muted">{app.repo} · {app.snapshot.branch}</p>
        <button type="button" className="text-btn" onClick={() => void app.refreshRepo()}>
          Reload
        </button>
      </div>
      {app.draft.length === 0 ? (
        <Empty title="Nothing selected" body="Open an app and choose the patches that should go into the next build." />
      ) : (
        app.draft.map((entry) => (
          <article key={`${entry.appName}-${entry.sourceName}`} className="card">
            <div className="card-top">
              <div>
                <h3>{entry.displayName}</h3>
                <p className="muted">{entry.appName} · {entry.sourceName}</p>
                <p className="muted">{entry.arches.join(', ') || 'arm64-v8a'}</p>
                <p className="muted">{overrideSummary(entry.overrides)}</p>
                {entry.newDownload ? <p className="muted">New {entry.newDownload.mirror} download definition</p> : null}
                {!entry.packageName ? <p className="muted">Package name was not in apps/ yet.</p> : null}
              </div>
              <button type="button" className="text-btn" onClick={() => app.removeEntry(entry.appName, entry.sourceName)}>
                Remove
              </button>
            </div>
          </article>
        ))
      )}
      {app.changes.length > 0 ? (
        <button type="button" className="text-btn" onClick={app.discardDraft}>
          Discard unpushed changes
        </button>
      ) : (
        <p className="muted">This matches the branch.</p>
      )}
      <button type="button" className="btn primary wide" disabled={app.changes.length === 0 || app.busy} onClick={() => setConfirm(true)}>
        Push configuration
      </button>
      {confirm ? (
        <Dialog
          title="Push to the default branch"
          confirmLabel={app.demo ? 'Store sample commit' : 'Push'}
          busy={app.busy}
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            void app.push().then(() => setConfirm(false))
          }}
        >
          <p>These files will be committed on {app.snapshot.branch}. The daily workflow checks out that branch.</p>
          <ul className="file-list">
            {app.changes.map((change) => (
              <li key={change.path}>
                <code>{change.content == null ? `delete ${change.path}` : change.path}</code>
              </li>
            ))}
          </ul>
        </Dialog>
      ) : null}
    </div>
  )
}
