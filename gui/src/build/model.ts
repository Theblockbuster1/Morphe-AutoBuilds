export type Verdict =
  | 'supported'
  | 'experimental'
  | 'untested'
  | 'too-new'
  | 'too-old'
  | 'no-patches'

export type Arch = 'arm64-v8a' | 'armeabi-v7a' | 'universal'

export type Host = 'github' | 'codeberg' | 'gitlab'

export type Mirror = 'apkmirror' | 'apkpure' | 'uptodown' | 'aptoide'

export interface PatchOption {
  key: string
  title: string
  description: string | null
  required: boolean
  type: string | null
  default: string | number | boolean | null
  values: unknown
}

export interface VersionTarget {
  version: string
  versionCodes: Record<string, number> | number | null
  isExperimental: boolean
}

export interface PatchInfo {
  name: string
  description: string
  defaultIncluded: boolean
  options: PatchOption[]
  targets: VersionTarget[]
}

export interface PatchGroup {
  packageName: string
  items: PatchInfo[]
}

export interface Bundle {
  id: string
  name: string
  repo: string | null
  host: Host
  kind: 'official' | 'community' | 'custom'
  indexId: string
  patches: PatchGroup[]
}

export interface CatalogApp {
  packageName: string
  name: string
  iconUrl: string | null
  category: string | null
}

export interface Registry {
  fetchedAt: number
  apps: CatalogApp[]
  bundles: Bundle[]
}

export interface InstalledApp {
  packageName: string
  name: string
  versionName: string | null
  versionCode: number | null
  iconUrl: string | null
}

export interface PatchOverride {
  name: string
  included: boolean
  options: Record<string, string>
}

export interface DownloadDraft {
  mirror: Mirror
  org: string
  name: string
  type: string
  arch: string
  dpi: string
  packageName: string
  version: string
}

export interface DraftEntry {
  packageName: string
  appName: string
  displayName: string
  sourceName: string
  sourceRepo: string | null
  sourceHost: Host
  cli: 'morphe' | 'revanced'
  arches: Arch[]
  buildName?: string
  overrides: PatchOverride[]
  newDownload: DownloadDraft | null
}

export interface PatchListEntry {
  app_name: string
  source: string
  build_name?: string
  extra: Record<string, unknown>
}

export interface ArchEntry {
  app_name: string
  source: string
  arches: Arch[]
  extra: Record<string, unknown>
}

export interface AppFileRef {
  path: string
  mirror: string
  appName: string
  packageName: string
}

export interface WorkflowInfo {
  id: number
  name: string
  path: string
  state: string
}

export interface RunInfo {
  id: number
  name: string
  status: string
  conclusion: string | null
  htmlUrl: string
  createdAt: string
  event: string
  branch: string
}

export interface RemoteSnapshot {
  fullName: string
  branch: string
  isPrivate: boolean
  patchList: PatchListEntry[]
  archList: ArchEntry[]
  sources: Record<string, unknown>
  sourceText: Record<string, string>
  patchText: Record<string, string>
  appFiles: AppFileRef[]
  workflowYml: string
  /** Workflow files that name the GitLab release project. */
  workflowFiles: Record<string, string>
  workflows: WorkflowInfo[]
  runs: RunInfo[]
}

export interface FileChange {
  path: string
  content: string | null
}

export interface IndexSettings {
  official: boolean
  community: boolean
  custom: CustomIndex[]
}

export interface CustomIndex {
  id: string
  name: string
  repo: string | null
  url: string
  enabled: boolean
}

export const ARCHES: Arch[] = ['arm64-v8a', 'armeabi-v7a', 'universal']

export const MIRRORS: Mirror[] = ['apkmirror', 'apkpure', 'uptodown', 'aptoide']

export const UPSTREAM_REPO = 'RookieEnough/Morphe-AutoBuilds'

export const OFFICIAL_INDEX_URL =
  'https://raw.githubusercontent.com/MorpheApp/morphe-patches/main/patches-list.json'

export const COMMUNITY_CATALOG_URL = 'https://morphe-patches.software/data/catalog.json'

export const COMMUNITY_APPS_URL = 'https://morphe-patches.software/data/apps.json'

export const VERDICT_LABEL: Record<Verdict, string> = {
  supported: 'Supported',
  experimental: 'Experimental',
  untested: 'Untested',
  'too-new': 'Too new',
  'too-old': 'Too old',
  'no-patches': 'No patches',
}
