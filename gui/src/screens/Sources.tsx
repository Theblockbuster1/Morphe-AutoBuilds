import { useState } from 'react'
import { repoFromSource } from '../config'
import { useApp } from '../store'

export function SourcesScreen() {
  const app = useApp()
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const official = app.registry?.bundles.filter((bundle) => bundle.kind === 'official') ?? []
  const community = app.registry?.bundles.filter((bundle) => bundle.kind === 'community') ?? []
  const officialPatches = official.reduce((sum, bundle) => sum + bundle.patches.reduce((inner, group) => inner + group.items.length, 0), 0)
  const communityPatches = community.reduce((sum, bundle) => sum + bundle.patches.reduce((inner, group) => inner + group.items.length, 0), 0)

  async function add() {
    setError(null)
    try {
      await app.addCustom(input)
      setInput('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add that source')
    }
  }

  return (
    <div className="page">
      <p className="lede">Official Morphe patches and the community catalog are on by default. Turn a source off to hide its patches while you browse.</p>
      <article className="card">
        <div className="card-top">
          <div>
            <h3>Morphe</h3>
            <p className="muted">MorpheApp/morphe-patches</p>
            <p className="muted">{officialPatches} patches across {official.reduce((sum, bundle) => sum + bundle.patches.length, 0)} apps</p>
          </div>
          <Toggle on={app.settings.official} label="Official patches" onChange={(on) => app.toggleIndex('official', on)} />
        </div>
      </article>
      <article className="card">
        <div className="card-top">
          <div>
            <h3>Community</h3>
            <p className="muted">morphe-patches.software</p>
            <p className="muted">{community.length} bundles · {communityPatches} patches</p>
          </div>
          <Toggle on={app.settings.community} label="Community patches" onChange={(on) => app.toggleIndex('community', on)} />
        </div>
      </article>

      <h3>Custom sources</h3>
      <div className="add-row">
        <input value={input} placeholder="owner/repo or patches JSON URL" onChange={(event) => setInput(event.target.value)} />
        <button type="button" className="btn primary" onClick={() => void add()}>
          Add
        </button>
      </div>
      {error ? <p className="banner error">{error}</p> : null}
      {app.settings.custom.map((source) => (
        <article key={source.id} className="card">
          <div className="card-top">
            <div>
              <h3>{source.name}</h3>
              <p className="muted">{source.repo || source.url}</p>
            </div>
            <Toggle on={source.enabled} label={source.name} onChange={(on) => app.toggleCustom(source.id, on)} />
          </div>
          <button type="button" className="text-btn" onClick={() => app.removeCustom(source.id)}>
            Remove
          </button>
        </article>
      ))}

      {app.snapshot ? (
        <>
          <h3>Build sources in {app.repo}</h3>
          {Object.keys(app.snapshot.sources).length === 0 ? <p className="muted">This repository has no sources yet.</p> : null}
          {Object.entries(app.snapshot.sources).map(([name, doc]) => {
            const parsed = repoFromSource(doc)
            return (
              <article key={name} className="card compact">
                <strong>{name}</strong>
                <p className="muted">{parsed ? `${parsed.repo} · ${parsed.cli}` : 'Unrecognized source file'}</p>
              </article>
            )
          })}
        </>
      ) : (
        <p className="banner">Sign in and choose a repository to see the sources the builder already uses.</p>
      )}
    </div>
  )
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <label className="switch">
      <span className="sr">{label}</span>
      <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} />
      <span />
    </label>
  )
}
