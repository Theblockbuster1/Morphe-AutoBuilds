import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useStore } from '@/state/store'
import { Badge, Button, Card, Chip, Switch, TextField } from '@/ui/primitives'
import { groupsFor } from '@/build/groups'
import {
  diffPatch,
  optionText,
  overrideSummary,
  patchSelectionHighlight,
  pushedPatchOverrides,
  resolveAppName,
  selectionOverride,
} from '@/build/config'
import { ARCHES, MIRRORS, type Arch, type DownloadDraft, type DraftEntry, type PatchOverride } from '@/build/model'
import { sourceIdentity } from '@/build/source'
import { useSession } from '@/build/session'
import type { PatchEntry } from '@/registry/schema'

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
  const baseline = useMemo(() => patchBaseline(active, existing), [patchKey, active, existing])
  const pushed = useMemo(() => {
    const overrides = pushedPatchOverrides(session.snapshot, packageName, active?.bundle.repo ?? '')
    return new Map(overrides.map((item) => [item.name, item]))
  }, [session.snapshot, packageName, active?.bundle.repo])

  useEffect(() => {
    setIncluded(baseline.included)
    setOptions(baseline.options)
  }, [baseline])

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
    const overrides: PatchOverride[] = active.patches.flatMap((patch) => {
      const selection = patchSelection(patch, baseline, included, options)
      return diffPatch(patch, selection.included, selection.options)
    })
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
            <div className="mt-4">
              <p className="md-label-large text-on-surface">Patches</p>
              <div className="mb-2 mt-2 flex flex-wrap gap-2">
                <Badge tone="primary">Changed from default</Badge>
                <Badge tone="tertiary">Unpushed</Badge>
              </div>
              <div className="flex flex-col gap-2">
                {active.patches.map((patch) => {
                  const selection = patchSelection(patch, baseline, included, options)
                  const highlight = patchSelectionHighlight(selection.override, pushed.get(patch.name))
                  return (
                    <Card key={patch.id} variant="outlined" className="relative p-3" style={patchHighlightStyle(highlight.changed, highlight.unpushed)}>
                      {highlight.changed && highlight.unpushed && (
                        <span aria-hidden className="absolute bottom-3 left-1.5 top-3 w-1.5 rounded-full bg-primary" />
                      )}
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="md-title-small text-on-surface">{patch.name}</p>
                          {(highlight.changed || highlight.unpushed) && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {highlight.changed && <Badge tone="primary">Changed</Badge>}
                              {highlight.unpushed && (
                                <span className="md-label-medium inline-flex items-center rounded-full bg-tertiary px-2.5 py-1 text-on-tertiary">
                                  Unpushed
                                </span>
                              )}
                            </div>
                          )}
                          {patch.description && <p className="md-body-small mt-1 text-on-surface-variant">{patch.description}</p>}
                        </div>
                        <Switch
                          checked={selection.included}
                          label={patch.name}
                          onCheckedChange={(checked) => setIncluded((current) => ({ ...current, [patch.name]: checked }))}
                        />
                      </div>
                      {selection.included && patch.options.length > 0 && (
                        <div className="mt-3 flex flex-col gap-2">
                          {patch.options.map((option) => (
                            <TextField
                              key={option.key}
                              label={option.title || option.key}
                              value={selection.options[option.key] ?? ''}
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
                  )
                })}
              </div>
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

interface PatchBaseline {
  included: Record<string, boolean>
  options: Record<string, Record<string, string>>
}

function patchBaseline(
  active: { bundle: { repo: string }; patches: PatchEntry[] } | null,
  existing: DraftEntry | null,
): PatchBaseline {
  const included: Record<string, boolean> = {}
  const options: Record<string, Record<string, string>> = {}
  if (!active) return { included, options }
  const same = existing && active.bundle.repo.toLowerCase().includes((existing.sourceRepo ?? '').toLowerCase())
  for (const patch of active.patches) {
    const saved = same ? existing?.overrides.find((item) => item.name === patch.name) : undefined
    included[patch.name] = saved ? saved.included : patch.default
    options[patch.name] = {}
    for (const option of patch.options) {
      options[patch.name][option.key] = saved?.options[option.key] ?? optionText(option.defaultValue)
    }
  }
  return { included, options }
}

function patchSelection(
  patch: PatchEntry,
  baseline: PatchBaseline,
  included: Record<string, boolean>,
  options: Record<string, Record<string, string>>,
): { included: boolean; options: Record<string, string>; override: PatchOverride | null } {
  const isIncluded = included[patch.name] ?? baseline.included[patch.name] ?? patch.default
  const values = { ...baseline.options[patch.name], ...options[patch.name] }
  return { included: isIncluded, options: values, override: selectionOverride(patch, isIncluded, values) }
}

/**
 * Unpushed takes the card fill. A patch that is also off its default keeps a
 * primary bar, because the fill can only carry one of the two colours.
 */
function patchHighlightStyle(changed: boolean, unpushed: boolean): CSSProperties | undefined {
  if (!changed && !unpushed) return undefined
  return {
    backgroundColor: unpushed ? 'var(--md-sys-color-tertiary-container)' : 'var(--md-sys-color-primary-container)',
    paddingLeft: changed && unpushed ? '1.35rem' : undefined,
  }
}
