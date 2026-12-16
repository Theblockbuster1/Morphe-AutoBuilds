import { useMemo, useState } from 'react'
import { bestVerdict, verdictFor } from '../verdicts'
import type { CatalogApp, InstalledApp, Verdict } from '../model'
import { coverageFor } from '../registry'
import { mergedBundles, useApp } from '../store'
import { Avatar, Empty, Segmented, VerdictChip, VirtualList } from '../ui'

interface Row {
  packageName: string
  name: string
  iconUrl: string | null
  category: string | null
  installed: InstalledApp | null
  patchCount: number
  bundleCount: number
  verdict: Verdict | null
  configured: boolean
  hasDownload: boolean
}

export function AppsScreen() {
  const app = useApp()
  const [scope, setScope] = useState<'installed' | 'all'>('installed')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [verdict, setVerdict] = useState<'all' | Verdict>('all')
  const [configuredOnly, setConfiguredOnly] = useState(false)
  const [downloadOnly, setDownloadOnly] = useState(false)

  const rows = useMemo(() => buildRows(app), [app.registry, app.customBundles, app.enabledIds, app.installed, app.draft, app.snapshot])
  const categories = useMemo(() => {
    const names = new Set(rows.map((row) => row.category).filter((item): item is string => Boolean(item)))
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [rows])

  const visible = rows.filter((row) => {
    if (scope === 'installed' && !row.installed) return false
    if (scope === 'all' && row.patchCount === 0) return false
    if (category !== 'all' && row.category !== category) return false
    if (verdict !== 'all' && row.verdict !== verdict) return false
    if (configuredOnly && !row.configured) return false
    if (downloadOnly && !row.hasDownload) return false
    const haystack = `${row.name} ${row.packageName}`.toLowerCase()
    return haystack.includes(query.trim().toLowerCase())
  })

  return (
    <div className="column">
      <div className="toolbar">
        <Segmented
          value={scope}
          onChange={setScope}
          options={[
            { id: 'installed', label: 'Installed' },
            { id: 'all', label: 'All apps' },
          ]}
        />
        <input className="search" value={query} placeholder="Search apps or packages" onChange={(event) => setQuery(event.target.value)} />
        <div className="chips">
          <select className="select" value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Category">
            <option value="all">All categories</option>
            {categories.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <select className="select" value={verdict} onChange={(event) => setVerdict(event.target.value as 'all' | Verdict)} aria-label="Verdict">
            <option value="all">Any verdict</option>
            <option value="supported">Supported</option>
            <option value="experimental">Experimental</option>
            <option value="untested">Untested</option>
            <option value="too-new">Too new</option>
            <option value="too-old">Too old</option>
            <option value="no-patches">No patches</option>
          </select>
          <button type="button" className={`chip ${configuredOnly ? 'on' : ''}`} onClick={() => setConfiguredOnly((value) => !value)}>
            In build
          </button>
          <button type="button" className={`chip ${downloadOnly ? 'on' : ''}`} onClick={() => setDownloadOnly((value) => !value)}>
            Has download
          </button>
        </div>
      </div>
      {app.loadingRegistry && !app.registry ? (
        <Empty title="Loading patches" body="Fetching the official patch list and the community catalog." />
      ) : visible.length === 0 ? (
        <Empty title="No apps" body="Try another search, or switch between installed apps and the full catalog." />
      ) : (
        <VirtualList
          items={visible}
          rowHeight={84}
          resetKey={`${scope}|${query}|${category}|${verdict}|${configuredOnly}|${downloadOnly}`}
          rowKey={(row) => row.packageName}
          render={(row) => (
            <button type="button" className="app-row" onClick={() => app.setScreen({ id: 'detail', packageName: row.packageName })}>
              <Avatar name={row.name} iconUrl={row.iconUrl || row.installed?.iconUrl} seed={row.packageName} />
              <span className="app-copy">
                <span className="app-title">
                  {row.name}
                  {row.configured ? <span className="mini">In build</span> : null}
                </span>
                <span className="muted">{row.packageName}</span>
                <span className="muted">
                  {row.patchCount} patches · {row.bundleCount} sources
                  {row.installed?.versionName ? ` · installed ${row.installed.versionName}` : ''}
                </span>
              </span>
              {row.verdict ? <VerdictChip verdict={row.verdict} /> : null}
            </button>
          )}
        />
      )}
    </div>
  )
}

function buildRows(app: ReturnType<typeof useApp>): Row[] {
  const bundles = mergedBundles(app.registry, app.customBundles)
  const coverage = coverageFor({ fetchedAt: 0, apps: app.registry?.apps ?? [], bundles }, app.enabledIds)
  const catalog = new Map<string, CatalogApp>((app.registry?.apps ?? []).map((item) => [item.packageName, item]))
  const packages = new Set<string>([...coverage.keys(), ...app.installed.map((item) => item.packageName)])
  const rows: Row[] = []
  for (const packageName of packages) {
    const sources = coverage.get(packageName) ?? []
    const installed = app.installed.find((item) => item.packageName === packageName) ?? null
    const known = catalog.get(packageName)
    const patchCount = sources.reduce((sum, source) => sum + source.patches.length, 0)
    const verdict =
      patchCount === 0
        ? installed
          ? 'no-patches'
          : null
        : installed
          ? bestVerdict(sources.map((source) => verdictFor(installed, source.patches.flatMap((patch) => patch.targets))))
          : null
    const configured = app.draft.some((entry) => entry.packageName === packageName)
    const hasDownload =
      Boolean(app.snapshot?.appFiles.some((file) => file.packageName === packageName)) ||
      app.draft.some((entry) => entry.packageName === packageName && entry.newDownload)
    rows.push({
      packageName,
      name: installed?.name || known?.name || packageName,
      iconUrl: known?.iconUrl ?? null,
      category: known?.category ?? null,
      installed,
      patchCount,
      bundleCount: sources.length,
      verdict,
      configured,
      hasDownload,
    })
  }
  const rank: Record<string, number> = { supported: 0, experimental: 1, untested: 2, 'too-new': 3, 'too-old': 4, 'no-patches': 5 }
  return rows.sort((a, b) => (rank[a.verdict ?? 'zzz'] ?? 6) - (rank[b.verdict ?? 'zzz'] ?? 6) || a.name.localeCompare(b.name))
}
