import { useEffect, useMemo, useState } from 'react'
import { useStore } from '@/state/store'
import { Badge, Button, Card, Chip, Switch, TextField } from '@/ui/primitives'
import { groupsFor } from '@/build/groups'
import { overrideSummary, resolveAppName } from '@/build/config'
import { ARCHES, MIRRORS, type Arch, type DownloadDraft, type DraftEntry, type PatchOverride } from '@/build/model'
import { sourceIdentity } from '@/build/source'
import { useSession } from '@/build/session'
import type { PatchEntry } from '@/registry/schema'

function optionText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

function blankDownload(packageName: string, label: string): DownloadDraft {
  return {
    mirror: 'apkmirror',
    org: '',
    name: label,
    type: 'APK',
    arch: 'universal',
    dpi: 'nodpi',
    packageName,
    version: '',
  }
}

export function BuildConfig({ packageName, label }: { packageName: string; label: string }) {
  const { index } = useStore()
  const session = useSession()
  const groups = useMemo(() => groupsFor(index, packageName), [index, packageName])
  const existing = session.draft.find((entry) => entry.packageName === packageName) ?? null
  const hasDownload = session.snapshot?.appFiles.some((file) => file.packageName === packageName) ?? false
  const [bundleId, setBundleId] = useState<string | null>(existing?.sourceRepo ? null : (groups[0]?.bundle.id ?? null))
  const [arches, setArches] = useState<Arch[]>(existing?.arches.length ? existing.arches : ['arm64-v8a'])
  const [buildName, setBuildName] = useState(existing?.buildName ?? '')
  const [included, setIncluded] = useState<Record<string, boolean>>({})
  const [options, setOptions] = useState<Record<string, Record<string, string>>>({})
  const [download, setDownload] = useState<DownloadDraft>(existing?.newDownload ?? blankDownload(packageName, label))
  const [message, setMessage] = useState<string | null>(null)

  const groupKey = groups.map((group) => group.bundle.id).join('|')
  useEffect(() => {
    const match = groups.find((group) => group.bundle.repo && existing?.sourceRepo && group.bundle.repo.toLowerCase().includes(existing.sourceRepo.toLowerCase()))
    setBundleId((match ?? groups[0])?.bundle.id ?? null)
  }, [groupKey, existing?.sourceRepo, groups])

  const active = groups.find((group) => group.bundle.id === bundleId) ?? null
  const patchKey = active?.patches.map((patch) => patch.id).join('|') ?? ''

  useEffect(() => {
    if (!active) return
    const same = existing && active.bundle.repo.toLowerCase().includes((existing.sourceRepo ?? '').toLowerCase())
    const nextIncluded: Record<string, boolean> = {}
    const nextOptions: Record<string, Record<string, string>> = {}
    for (const patch of active.patches) {
      const saved = same ? existing?.overrides.find((item) => item.name === patch.name) : undefined
      nextIncluded[patch.name] = saved ? saved.included : patch.default
      nextOptions[patch.name] = {}
      for (const option of patch.options) {
        nextOptions[patch.name][option.key] = saved?.options[option.key] ?? optionText(option.defaultValue)
      }
    }
    setIncluded(nextIncluded)
    setOptions(nextOptions)
  }, [patchKey, active, existing])

  const toggleArch = (arch: Arch) => {
    setArches((current) => {
      if (current.includes(arch)) {
        const next = current.filter((item) => item !== arch)
        return next.length ? next : current
      }
      return [...current, arch]
    })
  }

  const save = () => {
    if (!active) {
      setMessage('This package has no patches in the enabled sources.')
      return
    }
    const identity = sourceIdentity(active.bundle, session.snapshot, session.draft, packageName)
    if (!identity.sourceRepo) {
      setMessage('This source has no repository, so it cannot be written into sources/.')
      return
    }
    if (!hasDownload && !download.name.trim()) {
      setMessage('Add a download definition before this app can be built.')
      return
    }
    if (!hasDownload && download.mirror === 'apkmirror' && !download.org.trim()) {
      setMessage('APKMirror downloads need the organisation slug from the site URL.')
      return
    }
    const overrides: PatchOverride[] = active.patches.flatMap((patch) => diffPatch(patch, included[patch.name] ?? patch.default, options[patch.name] ?? {}))
    const appName = resolveAppName(session.snapshot, packageName, label, session.draft.filter((entry) => entry.packageName !== packageName))
    const entry: DraftEntry = {
      packageName,
      appName: existing?.appName || appName,
      displayName: label,
      sourceName: identity.sourceName,
      sourceRepo: identity.sourceRepo,
      sourceHost: identity.sourceHost,
      cli: identity.cli,
      arches,
      buildName: buildName.trim() || undefined,
      overrides,
      newDownload: hasDownload
        ? null
        : { ...download, name: download.name.trim(), org: download.org.trim(), packageName },
    }
    session.saveEntry(entry)
    setMessage(`Saved ${label}. ${overrideSummary(overrides)}.`)
  }

  if (!index) {
    return <p className="md-body-medium px-6 text-on-surface-variant">The patch index is still loading.</p>
  }

  return (
    <div className="mt-6 px-6">
      <h4 className="md-title-small mb-2 text-primary">Auto-build</h4>
      {groups.length === 0 ? (
        <Card variant="outlined" className="p-4">
          <p className="md-body-medium text-on-surface-variant">No enabled source publishes patches for this package.</p>
        </Card>
      ) : (
        <>
          <p className="md-label-large mb-2 text-on-surface">Patch source</p>
          <div className="flex flex-wrap gap-2">
            {groups.map((group) => (
              <Chip key={group.bundle.id} selected={group.bundle.id === bundleId} onClick={() => setBundleId(group.bundle.id)}>
                {group.bundle.name}
              </Chip>
            ))}
          </div>

          <p className="md-label-large mb-2 mt-4 text-on-surface">Architectures</p>
          <div className="flex flex-wrap gap-2">
            {ARCHES.map((arch) => (
              <Chip key={arch} selected={arches.includes(arch)} onClick={() => toggleArch(arch)}>
                {arch}
              </Chip>
            ))}
          </div>

          <div className="mt-4">
            <TextField label="Build name" value={buildName} onChange={(event) => setBuildName(event.target.value)} helper="Optional. Leave empty to use the app name." />
          </div>

          {active && (
            <div className="mt-4 flex flex-col gap-2">
              {active.patches.map((patch) => (
                <Card key={patch.id} variant="outlined" className="p-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="md-title-small text-on-surface">{patch.name}</p>
                      {patch.description && <p className="md-body-small mt-1 text-on-surface-variant">{patch.description}</p>}
                    </div>
                    <Switch
                      checked={included[patch.name] ?? patch.default}
                      label={patch.name}
                      onCheckedChange={(checked) => setIncluded((current) => ({ ...current, [patch.name]: checked }))}
                    />
                  </div>
                  {(included[patch.name] ?? patch.default) && patch.options.length > 0 && (
                    <div className="mt-3 flex flex-col gap-2">
                      {patch.options.map((option) => (
                        <TextField
                          key={option.key}
                          label={option.title || option.key}
                          value={options[patch.name]?.[option.key] ?? ''}
                          helper={option.description || option.key}
                          onChange={(event) =>
                            setOptions((current) => ({
                              ...current,
                              [patch.name]: { ...current[patch.name], [option.key]: event.target.value },
                            }))
                          }
                        />
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}

          <div className="mt-4">
            {hasDownload ? (
              <Badge tone="ok">Download definition already in the repository</Badge>
            ) : (
              <Card variant="outlined" className="p-3">
                <p className="md-title-small text-on-surface">Download definition</p>
                <p className="md-body-small mb-3 text-on-surface-variant">
                  The pipeline cannot build this package until apps/ has a JSON file for it.
                </p>
                <div className="mb-3 flex flex-wrap gap-2">
                  {MIRRORS.map((mirror) => (
                    <Chip key={mirror} selected={download.mirror === mirror} onClick={() => setDownload((current) => ({ ...current, mirror }))}>
                      {mirror}
                    </Chip>
                  ))}
                </div>
                <div className="flex flex-col gap-2">
                  <TextField label="App file name" value={download.name} onChange={(event) => setDownload((current) => ({ ...current, name: event.target.value }))} />
                  {download.mirror === 'apkmirror' && (
                    <>
                      <TextField label="Organisation" value={download.org} onChange={(event) => setDownload((current) => ({ ...current, org: event.target.value }))} helper="The org slug in the APKMirror URL." />
                      <TextField label="Type" value={download.type} onChange={(event) => setDownload((current) => ({ ...current, type: event.target.value }))} />
                      <TextField label="DPI" value={download.dpi} onChange={(event) => setDownload((current) => ({ ...current, dpi: event.target.value }))} />
                    </>
                  )}
                  <TextField label="Version" value={download.version} onChange={(event) => setDownload((current) => ({ ...current, version: event.target.value }))} helper="Leave empty to take the latest." />
                </div>
              </Card>
            )}
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Button icon="check" onClick={save}>
              {existing ? 'Update draft' : 'Add to build'}
            </Button>
            {existing && (
              <Button
                variant="outlined"
                icon="delete"
                onClick={() => {
                  session.removeEntry(packageName)
                  setMessage(`${label} removed from the draft.`)
                }}
              >
                Remove
              </Button>
            )}
          </div>
        </>
      )}
      {message && <p className="md-body-small mt-2 text-on-surface-variant">{message}</p>}
    </div>
  )
}

function diffPatch(patch: PatchEntry, isIncluded: boolean, values: Record<string, string>): PatchOverride[] {
  const changedOptions: Record<string, string> = {}
  for (const option of patch.options) {
    const value = (values[option.key] ?? '').trim()
    const initial = optionText(option.defaultValue).trim()
    if (value && value !== initial) changedOptions[option.key] = value
  }
  if (isIncluded === patch.default && Object.keys(changedOptions).length === 0) return []
  return [{ name: patch.name, included: isIncluded, options: isIncluded ? changedOptions : {} }]
}
