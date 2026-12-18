import type {
  Arch,
  ArchEntry,
  DownloadDraft,
  DraftEntry,
  FileChange,
  Host,
  PatchListEntry,
  PatchOverride,
  RemoteSnapshot,
} from './model'

const ARCHES = new Set<Arch>(['arm64-v8a', 'armeabi-v7a', 'universal'])

export function parsePatchFile(text: string): PatchOverride[] {
  const overrides: PatchOverride[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const sign = line[0]
    if (sign !== '+' && sign !== '-') continue
    let rest = line.slice(1).trim()
    const options: Record<string, string> = {}
    if (rest.includes('{') && rest.endsWith('}')) {
      const start = rest.indexOf('{')
      const body = rest.slice(start + 1, -1)
      rest = rest.slice(0, start).trim()
      for (const part of body.split(',')) {
        const eq = part.indexOf('=')
        if (eq <= 0) continue
        const key = part.slice(0, eq).trim()
        const value = part.slice(eq + 1).trim()
        if (key) options[key] = value
      }
    }
    if (!rest) continue
    overrides.push({ name: rest, included: sign === '+', options })
  }
  return overrides
}

/** Lines the builder turns into `-d` and `-e`/`-O` flags. Null keeps patch defaults. */
export function renderPatchFile(overrides: PatchOverride[]): string | null {
  const lines: string[] = []
  for (const override of overrides) {
    if (!override.included) {
      lines.push(`- ${override.name}`)
      continue
    }
    const options = Object.entries(override.options).filter(([key, value]) => key.trim() && value !== '')
    if (options.length === 0) lines.push(`+ ${override.name}`)
    else lines.push(`+ ${override.name} {${options.map(([key, value]) => `${key}=${value}`).join(', ')}}`)
  }
  if (lines.length === 0) return null
  return `${lines.join('\n')}\n`
}

export function overrideSummary(overrides: PatchOverride[]): string {
  if (overrides.length === 0) return 'Patch defaults'
  const included = overrides.filter((item) => item.included).length
  const excluded = overrides.filter((item) => !item.included).length
  const parts: string[] = []
  if (included) parts.push(`${included} forced on`)
  if (excluded) parts.push(`${excluded} excluded`)
  return parts.join(', ')
}

/** A patch plus the defaults the selection is compared against. */
export interface PatchSelectionPatch {
  name: string
  default: boolean
  options: { key: string; defaultValue: unknown }[]
}

export function optionText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

/** One override when the selection leaves the patch default, otherwise nothing. */
export function diffPatch(patch: PatchSelectionPatch, isIncluded: boolean, values: Record<string, string>): PatchOverride[] {
  const changedOptions: Record<string, string> = {}
  for (const option of patch.options) {
    const value = (values[option.key] ?? '').trim()
    const initial = optionText(option.defaultValue).trim()
    if (value && value !== initial) changedOptions[option.key] = value
  }
  if (isIncluded === patch.default && Object.keys(changedOptions).length === 0) return []
  return [{ name: patch.name, included: isIncluded, options: isIncluded ? changedOptions : {} }]
}

export function selectionOverride(
  patch: PatchSelectionPatch,
  isIncluded: boolean,
  values: Record<string, string>,
): PatchOverride | null {
  return diffPatch(patch, isIncluded, values)[0] ?? null
}

export function samePatchOverride(a: PatchOverride | null | undefined, b: PatchOverride | null | undefined): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  if (a.included !== b.included) return false
  const keys = new Set([...Object.keys(a.options), ...Object.keys(b.options)])
  for (const key of keys) {
    if ((a.options[key] ?? '') !== (b.options[key] ?? '')) return false
  }
  return true
}

export interface PatchSelectionHighlight {
  /** The selection is not the patch's published default. */
  changed: boolean
  /** The selection is not the override already stored in the repository. */
  unpushed: boolean
}

/**
 * Two independent marks for one patch row.
 *
 * `changed` follows the published default. `unpushed` follows the repository:
 * with no snapshot, or no patch file for this source, the pushed override is
 * empty, so any departure from the default is also unpushed.
 */
export function patchSelectionHighlight(
  current: PatchOverride | null,
  pushed: PatchOverride | null | undefined,
): PatchSelectionHighlight {
  return {
    changed: current != null,
    unpushed: !samePatchOverride(current, pushed ?? null),
  }
}

/** Overrides already committed for this package and source. Empty when nothing is pushed. */
export function pushedPatchOverrides(snapshot: RemoteSnapshot | null, packageName: string, bundleRepo: string): PatchOverride[] {
  if (!snapshot || !packageName || !bundleRepo) return []
  const repo = bundleRepo.toLowerCase()
  const entry = draftFromSnapshot(snapshot).find((item) => {
    if (item.packageName !== packageName) return false
    const source = (item.sourceRepo ?? '').toLowerCase()
    return source.length > 0 && repo.includes(source)
  })
  return entry?.overrides ?? []
}

export function parsePatchConfig(text: string): PatchListEntry[] {
  const data = JSON.parse(text) as { patch_list?: unknown[] } | unknown[]
  const list = Array.isArray(data) ? data : (data.patch_list ?? [])
  return list.filter(isRecord).map((entry) => {
    const extra = { ...entry }
    const appName = String(extra.app_name ?? '')
    const source = String(extra.source ?? '')
    const buildName = extra.build_name == null ? undefined : String(extra.build_name)
    delete extra.app_name
    delete extra.source
    delete extra.build_name
    return { app_name: appName, source, build_name: buildName, extra }
  })
}

export function renderPatchConfig(entries: PatchListEntry[]): string {
  return `${JSON.stringify(
    {
      patch_list: entries.map((entry) => {
        const row: Record<string, unknown> = { ...entry.extra, app_name: entry.app_name, source: entry.source }
        if (entry.build_name) row.build_name = entry.build_name
        return row
      }),
    },
    null,
    2,
  )}\n`
}

export function parseArchConfig(text: string): ArchEntry[] {
  const data = JSON.parse(text) as unknown
  if (!Array.isArray(data)) return []
  return data.filter(isRecord).map((entry) => {
    const extra = { ...entry }
    const appName = String(extra.app_name ?? '')
    const source = String(extra.source ?? '')
    const arches = Array.isArray(extra.arches) ? extra.arches.filter(isArch) : []
    delete extra.app_name
    delete extra.source
    delete extra.arches
    return { app_name: appName, source, arches, extra }
  })
}

export function renderArchConfig(entries: ArchEntry[]): string {
  return `${JSON.stringify(
    entries.map((entry) => ({
      ...entry.extra,
      app_name: entry.app_name,
      source: entry.source,
      arches: entry.arches,
    })),
    null,
    2,
  )}\n`
}

export function renderSource(entry: DraftEntry): string {
  const cli =
    entry.cli === 'revanced'
      ? { user: 'revanced', repo: 'revanced-cli', tag: 'latest' }
      : { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' }
  if (entry.sourceHost === 'gitlab') {
    return pretty(
      [{ name: entry.sourceName }, cli, { provider: 'gitlab', project: entry.sourceRepo ?? '', tag: 'latest' }],
      4,
    )
  }
  const [user = '', repo = ''] = (entry.sourceRepo ?? '').split('/')
  const patch: Record<string, string> = { user, repo, tag: 'latest' }
  if (entry.sourceHost === 'codeberg') patch.provider = 'codeberg'
  return pretty([{ name: entry.sourceName }, cli, patch], 4)
}

export function renderDownload(download: DownloadDraft): string {
  if (download.mirror === 'apkmirror') {
    return pretty(
      {
        org: download.org,
        name: download.name,
        type: download.type || 'APK',
        arch: download.arch || 'universal',
        dpi: download.dpi || 'nodpi',
        package: download.packageName,
        version: download.version,
      },
      4,
    )
  }
  return pretty({ name: download.name, package: download.packageName, version: download.version }, 4)
}

export function repoFromSource(doc: unknown): { repo: string; host: Host; cli: 'morphe' | 'revanced' } | null {
  if (!Array.isArray(doc)) return null
  let cli: 'morphe' | 'revanced' = 'morphe'
  let found: { repo: string; host: Host } | null = null
  for (const entry of doc) {
    if (!isRecord(entry)) continue
    const repoName = String(entry.repo ?? '')
    const user = String(entry.user ?? '')
    const provider = String(entry.provider ?? 'github').toLowerCase()
    if (repoName.toLowerCase().includes('revanced-cli')) cli = 'revanced'
    if (repoName.toLowerCase().includes('morphe-cli')) cli = 'morphe'
    if (provider === 'gitlab' && entry.project) {
      found = { repo: String(entry.project), host: 'gitlab' }
      continue
    }
    if (!user || !repoName) continue
    if (repoName.toLowerCase().includes('cli')) continue
    const host: Host = provider === 'codeberg' ? 'codeberg' : 'github'
    found = { repo: `${user}/${repoName}`, host }
  }
  if (!found) return null
  return { ...found, cli }
}

export function findSourceName(snapshot: RemoteSnapshot, repo: string): string | null {
  const want = repo.toLowerCase()
  for (const [name, doc] of Object.entries(snapshot.sources)) {
    const parsed = repoFromSource(doc)
    if (parsed && parsed.repo.toLowerCase() === want) return name
  }
  return null
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return slug || 'app'
}

export function uniqueSlug(base: string, used: Set<string>): string {
  const root = slugify(base)
  if (!used.has(root)) return root
  let index = 2
  while (used.has(`${root}-${index}`)) index += 1
  return `${root}-${index}`
}

export function resolveAppName(
  snapshot: RemoteSnapshot | null,
  packageName: string,
  displayName: string,
  draft: DraftEntry[],
): string {
  const matches = (snapshot?.appFiles ?? []).filter((file) => file.packageName === packageName)
  const preferred = preferAppFile(matches)
  if (preferred) return preferred.appName
  const used = new Set([...(snapshot?.appFiles ?? []).map((file) => file.appName), ...draft.map((entry) => entry.appName)])
  return uniqueSlug(displayName || packageName, used)
}

/**
 * Packages that belong in the "To be Patched" list.
 *
 * A package counts when it is in the working draft, or when the repository's
 * auto build already lists it. Removing an app from the draft does not drop it
 * until that removal is pushed, and adding one counts immediately.
 */
/** "Draft" only while there is something that has not been pushed. */
export function buildListTitle(input: {
  hasSnapshot: boolean
  draftCount: number
  changeCount: number
}): 'Draft' | 'Auto build' {
  const pending = input.changeCount > 0 || (!input.hasSnapshot && input.draftCount > 0)
  return pending ? 'Draft' : 'Auto build'
}

export function packagesInAutoBuild(snapshot: RemoteSnapshot | null, draft: DraftEntry[]): Set<string> {
  const packages = new Set<string>()
  for (const entry of draft) {
    if (entry.packageName) packages.add(entry.packageName)
  }
  if (!snapshot) return packages
  const listed = new Set(snapshot.patchList.map((entry) => entry.app_name).filter(Boolean))
  for (const file of snapshot.appFiles) {
    if (file.packageName && listed.has(file.appName)) packages.add(file.packageName)
  }
  return packages
}

export function draftFromSnapshot(snapshot: RemoteSnapshot): DraftEntry[] {
  return snapshot.patchList
    .filter((entry) => entry.app_name && entry.source)
    .map((entry) => {
      const matches = snapshot.appFiles.filter((file) => file.appName === entry.app_name)
      const file = preferAppFile(matches)
      const source = repoFromSource(snapshot.sources[entry.source])
      const arches =
        snapshot.archList.find((item) => item.app_name === entry.app_name && item.source === entry.source)?.arches ??
        ['arm64-v8a']
      const patchText = snapshot.patchText[`patches/${entry.app_name}-${entry.source}.txt`] ?? ''
      return {
        packageName: file?.packageName ?? '',
        appName: entry.app_name,
        displayName: entry.app_name,
        sourceName: entry.source,
        sourceRepo: source?.repo ?? null,
        sourceHost: source?.host ?? 'github',
        cli: source?.cli ?? 'morphe',
        arches: arches.length ? arches : ['arm64-v8a'],
        buildName: entry.build_name,
        overrides: patchText ? parsePatchFile(patchText) : [],
        newDownload: null,
      }
    })
}

export function planCommit(snapshot: RemoteSnapshot, draft: DraftEntry[]): FileChange[] {
  const changes: FileChange[] = []
  const patchList = renderPatchConfig(
    draft.map((entry) => ({
      app_name: entry.appName,
      source: entry.sourceName,
      build_name: entry.buildName,
      extra: snapshot.patchList.find((item) => item.app_name === entry.appName && item.source === entry.sourceName)?.extra ?? {},
    })),
  )
  if (!sameJson(patchList, renderPatchConfig(snapshot.patchList))) {
    changes.push({ path: 'patch-config.json', content: patchList })
  }

  const archList = renderArchConfig(
    draft.map((entry) => ({
      app_name: entry.appName,
      source: entry.sourceName,
      arches: entry.arches.length ? entry.arches : ['arm64-v8a'],
      extra:
        snapshot.archList.find((item) => item.app_name === entry.appName && item.source === entry.sourceName)?.extra ?? {},
    })),
  )
  if (!sameJson(archList, renderArchConfig(snapshot.archList))) {
    changes.push({ path: 'arch-config.json', content: archList })
  }

  const keepPatches = new Set<string>()
  for (const entry of draft) {
    const path = `patches/${entry.appName}-${entry.sourceName}.txt`
    keepPatches.add(path)
    const content = renderPatchFile(entry.overrides)
    const previous = snapshot.patchText[path]
    if (content == null) {
      if (previous != null) changes.push({ path, content: null })
      continue
    }
    if ((previous ?? '').trim() !== content.trim()) changes.push({ path, content })

    if (!snapshot.sources[entry.sourceName] && entry.sourceRepo) {
      const sourcePath = `sources/${entry.sourceName}.json`
      if (!changes.some((change) => change.path === sourcePath)) {
        changes.push({ path: sourcePath, content: renderSource(entry) })
      }
    }

    if (entry.newDownload && !snapshot.appFiles.some((file) => file.packageName === entry.packageName)) {
      const downloadPath = `apps/${entry.newDownload.mirror}/${entry.appName}.json`
      if (!changes.some((change) => change.path === downloadPath)) {
        changes.push({ path: downloadPath, content: renderDownload(entry.newDownload) })
      }
    }
  }

  for (const path of Object.keys(snapshot.patchText)) {
    if (!keepPatches.has(path)) changes.push({ path, content: null })
  }
  return changes
}

export function preferAppFile<T extends { mirror: string; appName: string }>(files: T[]): T | null {
  if (files.length === 0) return null
  const order = ['apkmirror', 'apkpure', 'uptodown', 'aptoide']
  return [...files].sort((a, b) => rank(order, a.mirror) - rank(order, b.mirror) || a.appName.localeCompare(b.appName))[0]
}

export const RELEASE_WORKFLOWS = [
  '.github/workflows/patch.yml',
  '.github/workflows/manual-patch.yml',
  '.github/workflows/rebuild-gitlab-links.yml',
]

export function rewriteGitlabProject(text: string, project: { id: string; path: string }): string {
  const line = `GITLAB_PROJECT_ID: "${project.id}" # ${project.path}`
  return text.replace(/GITLAB_PROJECT_ID:\s*"[0-9]+"[^\n]*/g, line)
}

export function gitlabProjectChanges(files: Record<string, string>, project: { id: string; path: string }): FileChange[] {
  const changes: FileChange[] = []
  for (const path of RELEASE_WORKFLOWS) {
    const text = files[path]
    if (text == null) continue
    const next = rewriteGitlabProject(text, project)
    if (next !== text) changes.push({ path, content: next })
  }
  return changes
}

export function parseGitlabProject(workflow: string): { id: string; path: string | null } | null {
  const match = workflow.match(/GITLAB_PROJECT_ID:\s*"(\d+)"(?:[^\n#]*#\s*([A-Za-z0-9_./-]+))?/)
  if (!match) return null
  const path = match[2]?.includes('/') ? match[2] : null
  return { id: match[1], path }
}

function pretty(value: unknown, spaces: number): string {
  return `${JSON.stringify(value, null, spaces)}\n`
}

function sameJson(next: string, previous: string): boolean {
  try {
    return JSON.stringify(sortKeys(JSON.parse(next))) === JSON.stringify(sortKeys(JSON.parse(previous)))
  } catch {
    return next.trim() === previous.trim()
  }
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (!isRecord(value)) return value
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) sorted[key] = sortKeys(value[key])
  return sorted
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isArch(value: unknown): value is Arch {
  return typeof value === 'string' && ARCHES.has(value as Arch)
}

function rank(order: string[], value: string): number {
  const index = order.indexOf(value)
  return index === -1 ? order.length : index
}
