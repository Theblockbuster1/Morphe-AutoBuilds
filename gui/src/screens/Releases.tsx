import { useEffect, useState } from 'react'
import { london } from '../format'
import { gitlabTarget, useApp } from '../store'

export function ReleasesScreen() {
  const app = useApp()
  const target = gitlabTarget(app.snapshot)
  const [tokenDraft, setTokenDraft] = useState(app.gitlabToken)
  useEffect(() => {
    void app.loadReleases()
  }, [app.snapshot?.workflowYml, app.gitlabToken])

  return (
    <div className="page">
      <p className="lede">
        Builds are published on GitLab project {target.id}
        {target.path ? ` (${target.path})` : ''}.
      </p>
      <a className="btn" href={app.releases?.pageUrl || target.page} target="_blank" rel="noreferrer">
        Open releases
      </a>
      {app.releasesError ? (
        <p className="banner error">
          {app.releasesError}. The project may be private. A token with read access can load the asset list, and the releases page stays linked either way.
        </p>
      ) : null}
      <label className="field">
        GitLab token
        <input
          type="password"
          value={tokenDraft}
          autoComplete="off"
          placeholder="Optional, for a private project"
          onChange={(event) => setTokenDraft(event.target.value)}
        />
      </label>
      <button
        type="button"
        className="btn"
        onClick={() => {
          void app.setGitlabToken(tokenDraft).then(() => app.loadReleases())
        }}
      >
        Save token and reload
      </button>
      {app.releases?.releases.map((release) => (
        <article key={release.tag || release.name} className="card">
          <h3>{release.name}</h3>
          <p className="muted">{release.tag}{release.releasedAt ? ` · ${london(release.releasedAt)}` : ''}</p>
          {release.assets.length === 0 ? <p className="muted">No linked assets.</p> : null}
          <ul className="file-list">
            {release.assets.map((asset) => (
              <li key={asset.url}>
                <a href={asset.url} target="_blank" rel="noreferrer">
                  {asset.name}
                </a>
              </li>
            ))}
          </ul>
        </article>
      ))}
    </div>
  )
}
