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

export function renderSource(entry: DraftEntry, tag = 'latest'): string {
  const releaseTag = tag.trim() || 'latest'
  const cli =
    entry.cli === 'revanced'
      ? { user: 'revanced', repo: 'revanced-cli', tag: 'latest' }
      : { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' }
  if (entry.sourceHost === 'gitlab') {
    return pretty(
      [{ name: entry.sourceName }, cli, { provider: 'gitlab', project: entry.sourceRepo ?? '', tag: releaseTag }],
      4,
    )
  }
  const [user = '', repo = ''] = (entry.sourceRepo ?? '').split('/')
  const patch: Record<string, string> = { user, repo, tag: releaseTag }
  if (entry.sourceHost === 'codeberg') patch.provider = 'codeberg'
  return pretty([{ name: entry.sourceName }, cli, patch], 4)
}

/** True when the committed source file names a different host, repo, or CLI. */
export function sourceFileNeedsUpdate(doc: unknown, entry: DraftEntry): boolean {
  const parsed = repoFromSource(doc)
  if (!parsed || !entry.sourceRepo) return true
  return (
    parsed.host !== entry.sourceHost ||
    normalizeRepo(parsed.repo) !== normalizeRepo(entry.sourceRepo) ||
    parsed.cli !== entry.cli
  )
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

export function repoFromSource(doc: unknown): { repo: string; host: Host; cli: 'morphe' | 'revanced'; tag: string } | null {
  if (!Array.isArray(doc)) return null
  let cli: 'morphe' | 'revanced' = 'morphe'
  let found: { repo: string; host: Host; tag: string } | null = null
  for (const entry of doc) {
    if (!isRecord(entry)) continue
    const repoName = String(entry.repo ?? '')
    const user = String(entry.user ?? '')
    const provider = String(entry.provider ?? 'github').toLowerCase()
    if (repoName.toLowerCase().includes('revanced-cli')) cli = 'revanced'
    if (repoName.toLowerCase().includes('morphe-cli')) cli = 'morphe'
    if (provider === 'gitlab' && entry.project) {
      found = { repo: String(entry.project), host: 'gitlab', tag: sourceTag(entry) }
      continue
    }
    if (!user || !repoName) continue
    if (repoName.toLowerCase().includes('cli')) continue
    const host: Host = provider === 'codeberg' ? 'codeberg' : 'github'
    found = { repo: `${user}/${repoName}`, host, tag: sourceTag(entry) }
  }
  if (!found) return null
  return { ...found, cli }
}

function sourceTag(entry: Record<string, unknown>): string {
  const tag = String(entry.tag ?? 'latest').trim().toLowerCase()
  return tag || 'latest'
}

/**
 * The source file for a repository. `crimera/piko` at `latest` and the same
 * repository at `dev` are different files, so a tag selects one of them.
 * With no tag, the release file (`latest`, then the plain repository name)
 * wins over a dev build that happens to be listed first.
 */
export function findSourceName(snapshot: RemoteSnapshot, repo: string, tag?: string): string | null {
  const want = normalizeRepo(repo)
  const wantTag = tag?.trim().toLowerCase()
  const matches: { name: string; tag: string }[] = []
  for (const [name, doc] of Object.entries(snapshot.sources)) {
    const parsed = repoFromSource(doc)
    if (!parsed || normalizeRepo(parsed.repo) !== want) continue
    if (wantTag && parsed.tag !== wantTag) continue
    matches.push({ name, tag: parsed.tag })
  }
  if (matches.length === 0) return null
  const slug = slugify(want.split('/').pop() || 'source')
  matches.sort((a, b) => {
    if (!wantTag && a.tag !== b.tag) {
      if (a.tag === 'latest') return -1
      if (b.tag === 'latest') return 1
    }
    const aSlug = a.name === slug ? 0 : 1
    const bSlug = b.name === slug ? 0 : 1
    if (aSlug !== bSlug) return aSlug - bSlug
    return a.name.length - b.name.length || a.name.localeCompare(b.name)
  })
  return matches[0].name
}

/**
 * Several apps can use one patch repository at the same tag. They share one
 * source file. Numbered copies (`morphe-patches-2`) only exist when a
 * different repository already took the plain name.
 */
export function canonicalSourceName(repo: string, names: string[], snapshot: RemoteSnapshot | null, tag = 'latest'): string {
  if (snapshot) {
    const known = findSourceName(snapshot, repo, tag)
    if (known) return known
  }
  const base = slugify(normalizeRepo(repo).split('/').pop() || 'source')
  if (names.includes(base) || names.length === 0) return base
  return names.slice().sort((a, b) => a.length - b.length || a.localeCompare(b))[0]
}

export function unifyDraftSources(snapshot: RemoteSnapshot | null, draft: DraftEntry[]): DraftEntry[] {
  const namesByKey = new Map<string, string[]>()
  for (const entry of draft) {
    if (!entry.sourceRepo) continue
    if (snapshot && committedSourceName(snapshot, entry)) continue
    const key = sourceGroupKey(snapshot, entry)
    const names = namesByKey.get(key)
    if (names) names.push(entry.sourceName)
    else namesByKey.set(key, [entry.sourceName])
  }
  let changed = false
  const next = draft.map((entry) => {
    if (!entry.sourceRepo) return entry
    const committed = snapshot ? committedSourceName(snapshot, entry) : null
    const sourceName =
      committed ??
      canonicalSourceName(
        entry.sourceRepo,
        namesByKey.get(sourceGroupKey(snapshot, entry)) ?? [],
        snapshot,
        tagFor(snapshot, entry),
      )
    if (sourceName === entry.sourceName) return entry
    changed = true
    return { ...entry, sourceName }
  })
  return changed ? next : draft
}

/** The name already committed for this app, when the draft still uses that repository. */
function committedSourceName(snapshot: RemoteSnapshot, entry: DraftEntry): string | null {
  if (!entry.sourceRepo) return null
  const want = normalizeRepo(entry.sourceRepo)
  const rows = snapshot.patchList.filter((row) => row.app_name === entry.appName && row.source)
  for (const row of rows) {
    if (row.source !== entry.sourceName) continue
    const parsed = repoFromSource(snapshot.sources[row.source])
    if (parsed && normalizeRepo(parsed.repo) === want) return row.source
  }
  for (const row of rows) {
    const parsed = repoFromSource(snapshot.sources[row.source])
    if (parsed && normalizeRepo(parsed.repo) === want) return row.source
  }
  return null
}

function tagFor(snapshot: RemoteSnapshot | null, entry: DraftEntry): string {
  if (!snapshot || !entry.sourceRepo) return 'latest'
  const parsed = repoFromSource(snapshot.sources[entry.sourceName])
  if (parsed && normalizeRepo(parsed.repo) === normalizeRepo(entry.sourceRepo)) return parsed.tag
  return 'latest'
}

function sourceGroupKey(snapshot: RemoteSnapshot | null, entry: DraftEntry): string {
  return `${normalizeRepo(entry.sourceRepo ?? '')}\0${tagFor(snapshot, entry)}`
}

function normalizeRepo(repo: string): string {
  return repo
    .trim()
    .replace(/^https?:\/\/(www\.)?(github\.com|gitlab\.com|codeberg\.org)\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase()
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
  // Apps that picked the same repository share one source name, including copies
  // that were numbered before that reuse existed.
  const entries = unifyDraftSources(snapshot, draft)
  // Compare against the draft a fresh load would build. Re-rendering every file
  // marks untouched patch files, spacing, and unmatched arch rows as edits.
  const baseline = draftFromSnapshot(snapshot)
  const baseByKey = new Map(baseline.map((entry) => [entryKey(entry.appName, entry.sourceName), entry]))
  const draftKeys = new Set(entries.map((entry) => entryKey(entry.appName, entry.sourceName)))
  const changes: FileChange[] = []

  const patchList = renderPatchConfig(patchEntries(snapshot, entries))
  if (!sameJson(patchList, renderPatchConfig(patchEntries(snapshot, baseline)))) {
    changes.push({ path: 'patch-config.json', content: patchList })
  }

  const archList = applyArchEdits(snapshot, entries, baseline, baseByKey, draftKeys)
  const renderedArch = renderArchConfig(archList)
  if (!sameJson(renderedArch, renderArchConfig(snapshot.archList))) {
    changes.push({ path: 'arch-config.json', content: renderedArch })
  }

  for (const entry of entries) {
    const path = `patches/${entry.appName}-${entry.sourceName}.txt`
    const previousEntry = baseByKey.get(entryKey(entry.appName, entry.sourceName))
    const overridesChanged = previousEntry == null || !sameOverrides(entry.overrides, previousEntry.overrides)
    if (overridesChanged) {
      const content = renderPatchFile(entry.overrides)
      const previous = snapshot.patchText[path]
      if (content == null) {
        if (previous != null) changes.push({ path, content: null })
      } else if ((previous ?? '').trim() !== content.trim()) {
        changes.push({ path, content })
      }
    }

    if (entry.sourceRepo) {
      const sourcePath = `sources/${entry.sourceName}.json`
      const existing = snapshot.sources[entry.sourceName]
      if (!changes.some((change) => change.path === sourcePath) && (!existing || sourceFileNeedsUpdate(existing, entry))) {
        const tag = existing ? (repoFromSource(existing)?.tag ?? 'latest') : 'latest'
        changes.push({ path: sourcePath, content: renderSource(entry, tag) })
      }
    }

    if (entry.newDownload && !snapshot.appFiles.some((file) => file.packageName === entry.packageName)) {
      const downloadPath = `apps/${entry.newDownload.mirror}/${entry.appName}.json`
      if (!changes.some((change) => change.path === downloadPath)) {
        changes.push({ path: downloadPath, content: renderDownload(entry.newDownload) })
      }
    }
  }

  for (const entry of baseline) {
    if (draftKeys.has(entryKey(entry.appName, entry.sourceName))) continue
    const path = `patches/${entry.appName}-${entry.sourceName}.txt`
    if (snapshot.patchText[path] != null) changes.push({ path, content: null })
  }
  return changes
}

function patchEntries(snapshot: RemoteSnapshot, draft: DraftEntry[]): PatchListEntry[] {
  return draft.map((entry) => ({
    app_name: entry.appName,
    source: entry.sourceName,
    build_name: entry.buildName,
    extra: snapshot.patchList.find((item) => item.app_name === entry.appName && item.source === entry.sourceName)?.extra ?? {},
  }))
}

/** Arch rows the draft did not edit stay in the file, including a source name that does not match the patch list. */
function applyArchEdits(
  snapshot: RemoteSnapshot,
  draft: DraftEntry[],
  baseline: DraftEntry[],
  baseByKey: Map<string, DraftEntry>,
  draftKeys: Set<string>,
): ArchEntry[] {
  const next = snapshot.archList.map((row) => ({ ...row, arches: [...row.arches], extra: { ...row.extra } }))
  for (const entry of draft) {
    const previous = baseByKey.get(entryKey(entry.appName, entry.sourceName))
    const arches = effectiveArches(entry.arches)
    if (previous && sameArches(arches, effectiveArches(previous.arches))) continue
    const index = next.findIndex((row) => row.app_name === entry.appName && row.source === entry.sourceName)
    if (index >= 0) next[index] = { ...next[index], arches }
    else next.push({ app_name: entry.appName, source: entry.sourceName, arches, extra: {} })
  }
  for (const entry of baseline) {
    const key = entryKey(entry.appName, entry.sourceName)
    if (draftKeys.has(key)) continue
    const index = next.findIndex((row) => row.app_name === entry.appName && row.source === entry.sourceName)
    if (index >= 0) next.splice(index, 1)
  }
  return next
}

function entryKey(appName: string, source: string): string {
  return `${appName}\0${source}`
}

function effectiveArches(arches: Arch[]): Arch[] {
  return arches.length ? arches : ['arm64-v8a']
}

function sameArches(left: Arch[], right: Arch[]): boolean {
  return left.length === right.length && left.every((arch, index) => arch === right[index])
}

function sameOverrides(left: PatchOverride[], right: PatchOverride[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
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
