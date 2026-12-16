import { london } from '../format'
import { useApp } from '../store'
import { Empty } from '../ui'

export function ActionsScreen() {
  const app = useApp()
  if (!app.snapshot) {
    return (
      <div className="page">
        <Empty title="Workflows need a repository" body="Sign in to run the daily build or a one-app manual build." />
        <button type="button" className="btn primary" onClick={() => app.setScreen({ id: 'signin' })}>
          Sign in
        </button>
      </div>
    )
  }
  const daily = app.snapshot.workflows.find((workflow) => workflow.path.endsWith('patch.yml'))
  const manual = app.snapshot.workflows.find((workflow) => workflow.path.endsWith('manual-patch.yml'))
  return (
    <div className="page">
      {app.demo ? <p className="banner">Sample actions. Nothing is sent to GitHub.</p> : null}
      <section className="card">
        <h3>Daily build</h3>
        <p className="muted">{daily ? daily.state : 'patch.yml was not listed'}</p>
        <div className="btn-row">
          <button type="button" className="btn primary" disabled={app.busy} onClick={() => void app.dispatchDaily(false)}>
            Run
          </button>
          <button type="button" className="btn" disabled={app.busy} onClick={() => void app.dispatchDaily(true)}>
            Force rebuild
          </button>
          {daily ? (
            <button type="button" className="btn" disabled={app.busy} onClick={() => void app.toggleWorkflow(daily.id, daily.state !== 'active')}>
              {daily.state === 'active' ? 'Disable' : 'Enable'}
            </button>
          ) : null}
        </div>
      </section>
      <section className="card">
        <h3>Manual build</h3>
        <p className="muted">{manual ? manual.state : 'manual-patch.yml was not listed'}</p>
        {app.draft.length === 0 ? <p className="muted">Add an app to the build first.</p> : null}
        {app.draft.map((entry) => (
          <div key={`${entry.appName}-${entry.sourceName}`} className="run">
            <div>
              <strong>{entry.displayName}</strong>
              <p className="muted">
                {entry.sourceName} · {entry.arches[0] ?? 'arm64-v8a'}
              </p>
            </div>
            <button type="button" className="btn" disabled={app.busy} onClick={() => void app.dispatchManual(entry)}>
              Build
            </button>
          </div>
        ))}
      </section>
      <h3>Recent runs</h3>
      {app.snapshot.runs.length === 0 ? <p className="muted">No runs yet.</p> : null}
      {app.snapshot.runs.map((run) => (
        <a key={run.id} className="run link" href={run.htmlUrl} target="_blank" rel="noreferrer">
          <div>
            <strong>{run.name}</strong>
            <p className="muted">
              {run.conclusion || run.status} · {run.event} · {london(run.createdAt)}
            </p>
          </div>
        </a>
      ))}
    </div>
  )
}
