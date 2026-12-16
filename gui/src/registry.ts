import type { Bundle, CatalogApp, Host, PatchInfo, PatchOption, Registry, VersionTarget } from './model'
import { COMMUNITY_APPS_URL, COMMUNITY_CATALOG_URL, OFFICIAL_INDEX_URL } from './model'
import { requestJson } from './http'

interface RawPatch {
  name?: string
  description?: string
  default?: boolean
  options?: unknown
  compatiblePackages?: RawPackage[]
  compatiblePackagesKey?: number
}

interface RawPackage {
  packageName?: string
  name?: string
  targets?: RawTarget[]
}

interface RawTarget {
  version?: string
  versionCodes?: VersionTarget['versionCodes']
  isExperimental?: boolean
  experimental?: boolean
}

interface RawCatalog {
  bundles?: {
    source?: string
    repo?: string
    name?: string
    patches?: RawPatch[]
    targetApps?: string[]
  }[]
  store?: Record<string, { name?: string; iconUrl?: string | null; category?: string | null }>
  compatibilities?: { packageName?: string; targets?: RawTarget[] }[]
}

const DB_NAME = 'morphe-autobuilds'
const STORE = 'kv'
const CACHE_KEY = 'registry-v1'
const MAX_AGE_MS = 12 * 60 * 60 * 1000

export async function loadRegistry(force = false): Promise<Registry> {
  const cached = force ? null : await readCache()
  if (cached && Date.now() - cached.fetchedAt < MAX_AGE_MS) return cached
  try {
    const fresh = await fetchRegistry()
    await writeCache(fresh)
    return fresh
  } catch (error) {
    if (cached) return cached
    throw error
  }
}

export async function fetchRegistry(): Promise<Registry> {
  const [official, catalog, apps] = await Promise.all([
    requestJson<unknown>(OFFICIAL_INDEX_URL),
    requestJson<RawCatalog>(COMMUNITY_CATALOG_URL),
    requestJson<Record<string, { n?: string; i?: string | null; c?: string | null }>>(COMMUNITY_APPS_URL).catch(() => ({})),
  ])
  return {
    fetchedAt: Date.now(),
    apps: normalizeApps(apps, catalog.store ?? {}),
    bundles: [normalizeOfficial(official), ...normalizeCommunity(catalog)].filter((bundle) => bundle.patches.length > 0),
  }
}

export function coverageFor(registry: Registry, enabled: Set<string>): Map<string, { bundle: Bundle; patches: PatchInfo[] }[]> {
  const map = new Map<string, { bundle: Bundle; patches: PatchInfo[] }[]>()
  for (const bundle of registry.bundles) {
    if (!enabled.has(bundle.indexId)) continue
    for (const group of bundle.patches) {
      const list = map.get(group.packageName) ?? []
      list.push({ bundle, patches: group.items })
      map.set(group.packageName, list)
    }
  }
  return map
}

export function normalizeOfficial(data: unknown): Bundle {
  const patches = new Map<string, PatchInfo[]>()
  const list = isRecord(data) && Array.isArray(data.patches) ? (data.patches as RawPatch[]) : []
  for (const patch of list) {
    for (const pkg of patch.compatiblePackages ?? []) {
      const packageName = pkg.packageName || pkg.name
      if (!packageName || !patch.name) continue
      pushPatch(patches, packageName, toPatch(patch, pkg.targets ?? []))
    }
  }
  return {
    id: 'official:MorpheApp/morphe-patches',
    name: 'Morphe',
    repo: 'MorpheApp/morphe-patches',
    host: 'github',
    kind: 'official',
    indexId: 'official',
    patches: [...patches.entries()].map(([packageName, items]) => ({ packageName, items })),
  }
}

export function normalizeCommunity(catalog: RawCatalog): Bundle[] {
  const compat = catalog.compatibilities ?? []
  const bundles: Bundle[] = []
  for (const raw of catalog.bundles ?? []) {
    if (!raw.repo) continue
    const groups = new Map<string, PatchInfo[]>()
    for (const patch of raw.patches ?? []) {
      const linked = patch.compatiblePackagesKey == null ? undefined : compat[patch.compatiblePackagesKey]
      const packageName = linked?.packageName || (raw.targetApps?.length === 1 ? raw.targetApps[0] : '')
      if (!packageName || !patch.name) continue
      pushPatch(groups, packageName, toPatch(patch, linked?.targets ?? []))
    }
    bundles.push({
      id: `community:${raw.repo}`,
      name: raw.name || raw.repo,
      repo: raw.repo,
      host: hostOf(raw.source),
      kind: 'community',
      indexId: 'community',
      patches: [...groups.entries()].map(([packageName, items]) => ({ packageName, items })),
    })
  }
  return bundles
}

export function normalizeCustom(data: unknown, repo: string | null, url: string): Bundle {
  const official = normalizeOfficial(data)
  if (official.patches.length === 0) {
    throw new Error('That URL has no patch list. Use a patches-list.json or a repository that publishes one.')
  }
  const id = `custom:${(repo ?? url).toLowerCase()}`
  return {
    ...official,
    id,
    name: repo ?? url.split('/').pop() ?? 'Custom',
    repo,
    host: 'github',
    kind: 'custom',
    indexId: id,
  }
}

export function normalizeApps(
  apps: Record<string, { n?: string; i?: string | null; c?: string | null }>,
  store: Record<string, { name?: string; iconUrl?: string | null; category?: string | null }>,
): CatalogApp[] {
  const names = new Set([...Object.keys(apps), ...Object.keys(store)])
  return [...names].map((packageName) => {
    const app = apps[packageName]
    const listed = store[packageName]
    return {
      packageName,
      name: app?.n || listed?.name || packageName,
      iconUrl: app?.i || listed?.iconUrl || null,
      category: listed?.category || app?.c || null,
    }
  })
}

export async function clearRegistryCache(): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(CACHE_KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

function toPatch(patch: RawPatch, targets: RawTarget[]): PatchInfo {
  return {
    name: patch.name ?? '',
    description: patch.description ?? '',
    defaultIncluded: patch.default !== false,
    options: normalizeOptions(patch.options),
    targets: targets.map((target) => ({
      version: String(target.version ?? ''),
      versionCodes: target.versionCodes ?? null,
      isExperimental: Boolean(target.isExperimental ?? target.experimental),
    })),
  }
}

function normalizeOptions(raw: unknown): PatchOption[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(isRecord).flatMap((option) => {
    const key = String(option.key ?? '')
    if (!key) return []
    return [
      {
        key,
        title: String(option.title ?? key),
        description: option.description == null ? null : String(option.description),
        required: Boolean(option.required),
        type: option.type == null ? null : String(option.type),
        default: (option.default ?? null) as PatchOption['default'],
        values: option.values ?? null,
      },
    ]
  })
}

function pushPatch(groups: Map<string, PatchInfo[]>, packageName: string, patch: PatchInfo): void {
  const list = groups.get(packageName) ?? []
  if (!list.some((item) => item.name === patch.name)) list.push(patch)
  groups.set(packageName, list)
}

function hostOf(source: string | undefined): Host {
  if (source === 'codeberg') return 'codeberg'
  if (source === 'gitlab') return 'gitlab'
  return 'github'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readCache(): Promise<Registry | null> {
  try {
    const db = await openDb()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const request = tx.objectStore(STORE).get(CACHE_KEY)
      request.onsuccess = () => resolve((request.result as Registry | undefined) ?? null)
      request.onerror = () => reject(request.error)
    })
  } catch {
    return null
  }
}

async function writeCache(registry: Registry): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(registry, CACHE_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // The list still works for this session when storage is full.
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
