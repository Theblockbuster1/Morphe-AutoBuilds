import { useEffect, useMemo, useState } from 'react'
import { resolveAppName } from '../config'
import { optionDefault } from '../format'
import type { Arch, DownloadDraft, DraftEntry, Mirror, PatchInfo, PatchOption, PatchOverride } from '../model'
import { ARCHES, MIRRORS } from '../model'
import { bestVerdict, verdictFor } from '../verdicts'
import { mergedBundles, sourceNameFor, useApp } from '../store'
import { Avatar, VerdictChip } from '../ui'

export function DetailScreen({ packageName }: { packageName: string }) {
  const app = useApp()
  const installed = app.installed.find((item) => item.packageName === packageName) ?? null
  const known = app.registry?.apps.find((item) => item.packageName === packageName)
  const name = installed?.name || known?.name || packageName
  const groups = useMemo(() => {
    const bundles = mergedBundles(app.registry, app.customBundles).filter((bundle) => app.enabledIds.has(bundle.indexId))
    return bundles.flatMap((bundle) => {
      const group = bundle.patches.find((item) => item.packageName === packageName)
      return group ? [{ bundle, patches: group.items }] : []
    })
  }, [app.registry, app.customBundles, app.enabledIds, packageName])
  const existing = app.draft.find((entry) => entry.packageName === packageName) ?? null
  const groupKey = groups.map((group) => group.bundle.id).join('|')
  const [sourceId, setSourceId] = useState<string | null>(null)
  const [arches, setArches] = useState<Arch[]>(existing?.arches?.length ? existing.arches : ['arm64-v8a'])
  const [buildName, setBuildName] = useState(existing?.buildName ?? '')
  const [selections, setSelections] = useState<Record<string, { included: boolean; options: Record<string, string> }>>({})
  const [download, setDownload] = useState<DownloadDraft>(blankDownload(packageName, name))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const match = groups.find((group) => group.bundle.repo && existing?.sourceRepo && group.bundle.repo.toLowerCase() === existing.sourceRepo.toLowerCase())
    setSourceId((match ?? groups[0])?.bundle.id ?? null)
  }, [groupKey, existing?.sourceRepo])

  const active = groups.find((group) => group.bundle.id === sourceId) ?? null

  useEffect(() => {
    if (!active) return
    const sameSource = existing && active.bundle.repo?.toLowerCase() === existing.sourceRepo?.toLowerCase()
    setSelections(initialSelections(active.patches, sameSource ? existing.overrides : []))
  }, [sourceId])

  const repoFile = app.snapshot?.appFiles.find((file) => file.packageName === packageName) ?? null
  const verdict = active
    ? verdictFor(installed, active.patches.flatMap((patch) => patch.targets))
    : groups.length === 0
      ? installed
        ? 'no-patches'
        : null
      : bestVerdict(groups.map((group) => verdictFor(installed, group.patches.flatMap((patch) => patch.targets))))

  function toggleArch(arch: Arch) {
    setArches((current) => {
      if (current.includes(arch)) return current.filter((item) => item !== arch)
      return [...current, arch]
    })
  }

  function save() {
    if (!active?.bundle.repo) {
      setError('Choose a patch source with a repository.')
      return
    }
    if (arches.length === 0) {
      setError('Choose at least one architecture.')
      return
    }
    let nextDownload: DownloadDraft | null = existing?.newDownload ?? null
    if (!repoFile) {
      if (!download.name.trim() || (download.mirror === 'apkmirror' && !download.org.trim())) {
        setError('This package has no download definition yet. Fill in the mirror form before adding it.')
        return
      }
      nextDownload = { ...download, name: download.name.trim(), org: download.org.trim(), packageName }
    }
    const appName = existing?.appName || resolveAppName(app.snapshot, packageName, name, app.draft)
    const entry: DraftEntry = {
      packageName,
      appName,
      displayName: name,
      sourceName: existing?.sourceRepo?.toLowerCase() === active.bundle.repo.toLowerCase()
        ? existing.sourceName
        : sourceNameFor(app.snapshot, app.draft, active.bundle.repo, active.bundle.name),
      sourceRepo: active.bundle.repo,
      sourceHost: active.bundle.host,
      cli: active.bundle.repo.toLowerCase().includes('revanced') && !active.bundle.repo.toLowerCase().includes('morphe') ? 'revanced' : 'morphe',
      arches,
      buildName: buildName.trim() || undefined,
      overrides: active.patches.length ? overridesFrom(active.patches, selections) : (existing?.overrides ?? []),
      newDownload: repoFile ? null : nextDownload,
    }
    app.saveEntry(entry)
  }

  return (
    <div className="detail">
      <button type="button" className="back" onClick={() => app.setScreen({ id: 'apps' })}>
        Back
      </button>
      <header className="detail-head">
        <Avatar name={name} iconUrl={known?.iconUrl || installed?.iconUrl} seed={packageName} />
        <div>
          <h2>{name}</h2>
          <p className="muted">{packageName}</p>
          <p className="muted">{installed ? `Installed ${installed.versionName ?? 'unknown version'}` : 'Not installed'}</p>
        </div>
        {verdict ? <VerdictChip verdict={verdict} /> : null}
      </header>

      {groups.length === 0 ? (
        <p className="banner">No enabled source has patches for this package.</p>
      ) : (
        <>
          <h3>Patch source</h3>
          <div className="source-list">
            {groups.map((group) => {
              const groupVerdict = installed ? verdictFor(installed, group.patches.flatMap((patch) => patch.targets)) : null
              return (
                <button
                  key={group.bundle.id}
                  type="button"
                  className={`source-card ${group.bundle.id === sourceId ? 'on' : ''}`}
                  onClick={() => setSourceId(group.bundle.id)}
                >
                  <strong>{group.bundle.name}</strong>
                  <span className="muted">{group.bundle.repo}</span>
                  <span className="muted">{group.patches.length} patches{groupVerdict ? ` · ${groupVerdict}` : ''}</span>
                </button>
              )
            })}
          </div>
        </>
      )}

      <h3>Architectures</h3>
      <div className="chips">
        {ARCHES.map((arch) => (
          <button key={arch} type="button" className={`chip ${arches.includes(arch) ? 'on' : ''}`} onClick={() => toggleArch(arch)}>
            {arch}
          </button>
        ))}
      </div>
      <label className="field">
        Build name
        <input value={buildName} placeholder="Optional file name" onChange={(event) => setBuildName(event.target.value)} />
      </label>

      {repoFile ? (
        <p className="banner">Download definition already in the repo at {repoFile.path}.</p>
      ) : (
        <DownloadForm download={download} onChange={setDownload} />
      )}

      <h3>Patches</h3>
      {active ? (
        <div className="patch-list">
          {active.patches.map((patch) => (
            <PatchRow
              key={patch.name}
              patch={patch}
              selection={selections[patch.name] ?? { included: patch.defaultIncluded, options: {} }}
              onChange={(selection) => setSelections((current) => ({ ...current, [patch.name]: selection }))}
            />
          ))}
        </div>
      ) : null}

      {error ? <p className="banner error">{error}</p> : null}
      <button type="button" className="btn primary wide" onClick={save} disabled={!active}>
        Add to auto-build
      </button>
    </div>
  )
}

function PatchRow({
  patch,
  selection,
  onChange,
}: {
  patch: PatchInfo
  selection: { included: boolean; options: Record<string, string> }
  onChange: (selection: { included: boolean; options: Record<string, string> }) => void
}) {
  const [open, setOpen] = useState(false)
  const versions = patch.targets.slice(0, 6)
  return (
    <article className="patch">
      <div className="patch-top">
        <div>
          <strong>{patch.name}</strong>
          {patch.description ? <p>{patch.description}</p> : null}
          {versions.length > 0 ? (
            <div className="chips tight">
              {versions.map((target) => (
                <span key={target.version} className={`chip tiny ${target.isExperimental ? 'warn' : ''}`}>
                  {target.version}
                  {target.isExperimental ? ' exp' : ''}
                </span>
              ))}
              {patch.targets.length > versions.length ? <span className="chip tiny">+{patch.targets.length - versions.length}</span> : null}
            </div>
          ) : (
            <p className="muted">No declared versions</p>
          )}
        </div>
        <label className="switch">
          <input
            type="checkbox"
            checked={selection.included}
            onChange={(event) => onChange({ ...selection, included: event.target.checked })}
          />
          <span />
        </label>
      </div>
      {selection.included ? (
        <button type="button" className="text-btn" onClick={() => setOpen((value) => !value)}>
          {open ? 'Hide options' : 'Options'}
        </button>
      ) : null}
      {open && selection.included ? (
        <div className="options">
          {patch.options.map((option) => (
            <OptionField
              key={option.key}
              option={option}
              value={selection.options[option.key] ?? optionDefault(option.default)}
              onChange={(value) => onChange({ ...selection, options: { ...selection.options, [option.key]: value } })}
            />
          ))}
          <ExtraOptions
            known={new Set(patch.options.map((option) => option.key))}
            options={selection.options}
            onChange={(options) => onChange({ ...selection, options })}
          />
        </div>
      ) : null}
    </article>
  )
}

function OptionField({ option, value, onChange }: { option: PatchOption; value: string; onChange: (value: string) => void }) {
  const bool = (option.type ?? '').toLowerCase().includes('boolean')
  const choices = choicesOf(option.values)
  return (
    <label className="field">
      {option.title}
      {option.description ? <span className="muted">{option.description}</span> : null}
      {bool ? (
        <select value={value || 'false'} onChange={(event) => onChange(event.target.value)}>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      ) : choices ? (
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">Default</option>
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      ) : (
        <input value={value} placeholder={optionDefault(option.default) || option.key} onChange={(event) => onChange(event.target.value)} />
      )}
    </label>
  )
}

function ExtraOptions({
  known,
  options,
  onChange,
}: {
  known: Set<string>
  options: Record<string, string>
  onChange: (options: Record<string, string>) => void
}) {
  const extras = Object.entries(options).filter(([key]) => !known.has(key))
  return (
    <div className="extras">
      {extras.map(([key, value]) => (
        <div key={key} className="pair">
          <input
            value={key}
            aria-label="Option key"
            onChange={(event) => {
              const next = { ...options }
              delete next[key]
              if (event.target.value) next[event.target.value] = value
              onChange(next)
            }}
          />
          <input
            value={value}
            aria-label="Option value"
            onChange={(event) => onChange({ ...options, [key]: event.target.value })}
          />
        </div>
      ))}
      <button
        type="button"
        className="text-btn"
        onClick={() => onChange({ ...options, '': '' })}
      >
        Add option
      </button>
    </div>
  )
}

function DownloadForm({ download, onChange }: { download: DownloadDraft; onChange: (download: DownloadDraft) => void }) {
  function set<K extends keyof DownloadDraft>(key: K, value: DownloadDraft[K]) {
    onChange({ ...download, [key]: value })
  }
  return (
    <div className="card">
      <h3>Download definition</h3>
      <p className="muted">The builder needs an apps file before this package can be built.</p>
      <label className="field">
        Mirror
        <select value={download.mirror} onChange={(event) => set('mirror', event.target.value as Mirror)}>
          {MIRRORS.map((mirror) => (
            <option key={mirror} value={mirror}>
              {mirror}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        App slug
        <input value={download.name} onChange={(event) => set('name', event.target.value)} />
      </label>
      {download.mirror === 'apkmirror' ? (
        <>
          <label className="field">
            Organization
            <input value={download.org} placeholder="google-inc" onChange={(event) => set('org', event.target.value)} />
          </label>
          <label className="field">
            Type
            <input value={download.type} onChange={(event) => set('type', event.target.value)} />
          </label>
          <label className="field">
            DPI
            <input value={download.dpi} onChange={(event) => set('dpi', event.target.value)} />
          </label>
        </>
      ) : null}
      <label className="field">
        Version
        <input value={download.version} placeholder="Empty uses the newest compatible build" onChange={(event) => set('version', event.target.value)} />
      </label>
    </div>
  )
}

function initialSelections(patches: PatchInfo[], overrides: PatchOverride[]) {
  const selections: Record<string, { included: boolean; options: Record<string, string> }> = {}
  for (const patch of patches) {
    const override = overrides.find((item) => item.name === patch.name)
    const options: Record<string, string> = {}
    for (const option of patch.options) options[option.key] = override?.options[option.key] ?? optionDefault(option.default)
    for (const [key, value] of Object.entries(override?.options ?? {})) options[key] = value
    selections[patch.name] = { included: override ? override.included : patch.defaultIncluded, options }
  }
  return selections
}

function overridesFrom(patches: PatchInfo[], selections: Record<string, { included: boolean; options: Record<string, string> }>): PatchOverride[] {
  const overrides: PatchOverride[] = []
  for (const patch of patches) {
    const selection = selections[patch.name]
    const included = selection?.included ?? patch.defaultIncluded
    const options: Record<string, string> = {}
    if (included) {
      for (const [key, value] of Object.entries(selection?.options ?? {})) {
        if (!key.trim()) continue
        const defined = patch.options.find((option) => option.key === key)
        const fallback = defined ? optionDefault(defined.default) : ''
        if (value !== '' && value !== fallback) options[key] = value
      }
    }
    if (included !== patch.defaultIncluded || Object.keys(options).length > 0) {
      overrides.push({ name: patch.name, included, options })
    }
  }
  return overrides
}

function choicesOf(values: unknown): { value: string; label: string }[] | null {
  if (!values) return null
  if (Array.isArray(values)) return values.map((value) => ({ value: String(value), label: String(value) }))
  if (typeof values === 'object') {
    return Object.entries(values as Record<string, string>).map(([value, label]) => ({ value, label: String(label) }))
  }
  return null
}

function blankDownload(packageName: string, name: string): DownloadDraft {
  return {
    mirror: 'apkmirror',
    org: '',
    name: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app',
    type: 'APK',
    arch: 'universal',
    dpi: 'nodpi',
    packageName,
    version: '',
  }
}
