import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Bridge } from './bridge'
import { draftFromSnapshot, findSourceName, parseGitlabProject, planCommit, uniqueSlug } from './config'
import { applyDemoCommit, applyDemoDispatch, createDemoState, demoSnapshot, type DemoState } from './demo'
import { london } from './format'
import {
  commitFiles,
  customSourceUrls,
  dispatchWorkflow,
  fetchProfile,
  forkUpstream,
  listRepos,
  pollDeviceFlow,
  readRepo,
  setWorkflowEnabled,
  startDeviceFlow,
  type DeviceStart,
  type Profile,
  type RepoChoice,
} from './github'
import { loadGitlabReleases, releasePage, type GitlabListing } from './gitlab'
import { requestJson } from './http'
import type { Bundle, DraftEntry, FileChange, IndexSettings, InstalledApp, Registry, RemoteSnapshot } from './model'
import { DEFAULT_GITLAB } from './model'
import { clearRegistryCache, loadRegistry, normalizeCustom } from './registry'

export type Screen =
  | { id: 'apps' | 'sources' | 'builds' | 'actions' | 'releases' | 'settings' | 'signin' | 'repo' }
  | { id: 'detail'; packageName: string }

interface Session extends Profile {
  token: string
}

interface Store {
  registry: Registry | null
  registryError: string | null
  loadingRegistry: boolean
  installed: InstalledApp[]
  settings: IndexSettings
  customBundles: Bundle[]
  session: Session | null
  demo: boolean
  repo: string | null
  repos: RepoChoice[]
  snapshot: RemoteSnapshot | null
  sync: { done: number; total: number } | null
  syncError: string | null
  draft: DraftEntry[]
  screen: Screen
  notice: string | null
  busy: boolean
  device: DeviceStart | null
  clientId: string
  gitlabToken: string
  releases: GitlabListing | null
  releasesError: string | null
  enabledIds: Set<string>
  changes: FileChange[]
  setScreen: (screen: Screen) => void
  setClientId: (value: string) => void
  setGitlabToken: (value: string) => Promise<void>
  signInWithToken: (token: string) => Promise<void>
  beginDevice: () => Promise<void>
  cancelDevice: () => void
  useDemo: () => void
  signOut: () => Promise<void>
  refreshIndexes: () => Promise<void>
  toggleIndex: (id: 'official' | 'community', enabled: boolean) => void
  addCustom: (input: string) => Promise<void>
  toggleCustom: (id: string, enabled: boolean) => void
  removeCustom: (id: string) => void
  selectRepo: (fullName: string) => Promise<void>
  forkRepo: () => Promise<void>
  refreshRepo: () => Promise<void>
  saveEntry: (entry: DraftEntry) => void
  removeEntry: (appName: string, sourceName: string) => void
  discardDraft: () => void
  push: () => Promise<void>
  dispatchDaily: (force: boolean) => Promise<void>
  dispatchManual: (entry: DraftEntry) => Promise<void>
  toggleWorkflow: (id: number, enabled: boolean) => Promise<void>
  loadReleases: () => Promise<void>
}

const Ctx = createContext<Store | null>(null)

const SETTINGS_KEY = 'index_settings'
const CLIENT_KEY = 'oauth_client_id'
const REPO_KEY = 'selected_repo'
const DEMO_KEY = 'demo_mode'
const TOKEN_KEY = 'github_token'
const GITLAB_KEY = 'gitlab_token'

const DEFAULT_SETTINGS: IndexSettings = { official: true, community: true, custom: [] }

export function AppProvider({ children }: { children: ReactNode }) {
  const [registry, setRegistry] = useState<Registry | null>(null)
  const [registryError, setRegistryError] = useState<string | null>(null)
  const [loadingRegistry, setLoadingRegistry] = useState(true)
  const [installed, setInstalled] = useState<InstalledApp[]>([])
  const [settings, setSettings] = useState<IndexSettings>(DEFAULT_SETTINGS)
  const [customBundles, setCustomBundles] = useState<Bundle[]>([])
  const [session, setSession] = useState<Session | null>(null)
  const [demo, setDemo] = useState(false)
  const [repo, setRepo] = useState<string | null>(null)
  const [repos, setRepos] = useState<RepoChoice[]>([])
  const [snapshot, setSnapshot] = useState<RemoteSnapshot | null>(null)
  const [sync, setSync] = useState<{ done: number; total: number } | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [draft, setDraft] = useState<DraftEntry[]>([])
  const [screen, setScreen] = useState<Screen>({ id: 'apps' })
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [device, setDevice] = useState<DeviceStart | null>(null)
  const [clientId, setClientIdState] = useState('')
  const [gitlabToken, setGitlabTokenState] = useState('')
  const [releases, setReleases] = useState<GitlabListing | null>(null)
  const [releasesError, setReleasesError] = useState<string | null>(null)
  const demoRef = useRef<DemoState | null>(null)
  const gitlabRef = useRef('')
  const deviceAbort = useRef<AbortController | null>(null)
  const sessionRef = useRef<Session | null>(null)
  const snapshotRef = useRef<RemoteSnapshot | null>(null)
  sessionRef.current = session
  snapshotRef.current = snapshot

  const enabledIds = useMemo(() => {
    const ids = new Set<string>()
    if (settings.official) ids.add('official')
    if (settings.community) ids.add('community')
    for (const source of settings.custom) if (source.enabled) ids.add(source.id)
    return ids
  }, [settings])

  const changes = useMemo(() => (snapshot ? planCommit(snapshot, draft) : []), [snapshot, draft])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 4200)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const storedSettings = localStorage.getItem(SETTINGS_KEY)
    if (storedSettings) {
      try {
        setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(storedSettings) })
      } catch {
        // Ignore a corrupt local setting and keep both indexes on.
      }
    }
    setClientIdState(localStorage.getItem(CLIENT_KEY) ?? '')
    void (async () => {
      try {
        const [apps, gitlab] = await Promise.all([Bridge.getInstalledApps(), Bridge.getSecret({ key: GITLAB_KEY })])
        setInstalled(apps.apps)
        gitlabRef.current = gitlab.value ?? ''
        setGitlabTokenState(gitlab.value ?? '')
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not read installed apps')
      }
      try {
        setRegistry(await loadRegistry(false))
      } catch (error) {
        setRegistryError(error instanceof Error ? error.message : 'Could not load patch indexes')
      } finally {
        setLoadingRegistry(false)
      }
      const token = (await Bridge.getSecret({ key: TOKEN_KEY })).value
      if (localStorage.getItem(DEMO_KEY) === '1') {
        openDemo()
        return
      }
      if (!token) return
      try {
        const profile = await fetchProfile(token)
        const next = { ...profile, token }
        setSession(next)
        const saved = localStorage.getItem(REPO_KEY)
        if (saved) await openRepo(next, saved)
        else setScreen({ id: 'repo' })
      } catch {
        await Bridge.deleteSecret({ key: TOKEN_KEY })
      }
    })()
    // Boot runs once. openDemo and openRepo are stable enough for that call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function persistSettings(next: IndexSettings) {
    setSettings(next)
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
  }

  function persistDraft(next: DraftEntry[], fullName: string | null) {
    setDraft(next)
    if (!fullName) return
    localStorage.setItem(`draft:${fullName}`, JSON.stringify(next))
  }

  function openDemo() {
    const state = createDemoState()
    demoRef.current = state
    const snap = demoSnapshot(state)
    setDemo(true)
    setSession(null)
    setRepo(snap.fullName)
    setSnapshot(snap)
    setDraft(readDraft(snap))
    setSyncError(null)
    localStorage.setItem(DEMO_KEY, '1')
    setScreen({ id: 'apps' })
  }

  async function openRepo(next: Session, fullName: string) {
    setRepo(fullName)
    localStorage.setItem(REPO_KEY, fullName)
    setSync({ done: 0, total: 0 })
    setSyncError(null)
    try {
      const snap = await readRepo(next.token, fullName, (done, total) => setSync({ done, total }))
      setSnapshot(snap)
      setDraft(readDraft(snap))
      setScreen({ id: 'apps' })
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : 'Could not read the repository')
      setScreen({ id: 'repo' })
    } finally {
      setSync(null)
    }
  }

  async function signInWithToken(token: string) {
    const trimmed = token.trim()
    if (!trimmed) throw new Error('Paste a GitHub token')
    setBusy(true)
    try {
      const profile = await fetchProfile(trimmed)
      const next = { ...profile, token: trimmed }
      await Bridge.setSecret({ key: TOKEN_KEY, value: trimmed })
      localStorage.removeItem(DEMO_KEY)
      demoRef.current = null
      setDemo(false)
      setSession(next)
      setSnapshot(null)
      setDraft([])
      const owned = await listRepos(trimmed)
      setRepos(owned)
      const saved = localStorage.getItem(REPO_KEY)
      const preferred = owned.find((item) => item.fullName === saved) ?? owned.find((item) => item.fullName.endsWith('/Morphe-AutoBuilds'))
      if (preferred) await openRepo(next, preferred.fullName)
      else setScreen({ id: 'repo' })
      setNotice(`Signed in as ${profile.login}`)
    } finally {
      setBusy(false)
    }
  }

  async function beginDevice() {
    if (!clientId.trim()) throw new Error('Add a GitHub OAuth client id in Settings first')
    deviceAbort.current?.abort()
    const controller = new AbortController()
    deviceAbort.current = controller
    setBusy(true)
    try {
      const start = await startDeviceFlow(clientId.trim())
      setDevice(start)
      setBusy(false)
      const token = await pollDeviceFlow(clientId.trim(), start, controller.signal)
      setDevice(null)
      await signInWithToken(token)
    } catch (error) {
      setDevice(null)
      if (error instanceof Error && error.message === 'Sign-in cancelled') return
      throw error
    } finally {
      setBusy(false)
    }
  }

  function cancelDevice() {
    deviceAbort.current?.abort()
    setDevice(null)
  }

  async function signOut() {
    await Bridge.deleteSecret({ key: TOKEN_KEY })
    localStorage.removeItem(DEMO_KEY)
    localStorage.removeItem(REPO_KEY)
    demoRef.current = null
    setSession(null)
    setDemo(false)
    setRepo(null)
    setSnapshot(null)
    setDraft([])
    setRepos([])
    setScreen({ id: 'apps' })
    setNotice('Signed out')
  }

  async function refreshIndexes() {
    setLoadingRegistry(true)
    setRegistryError(null)
    try {
      await clearRegistryCache()
      setRegistry(await loadRegistry(true))
      setNotice('Patch indexes updated')
    } catch (error) {
      setRegistryError(error instanceof Error ? error.message : 'Could not refresh indexes')
    } finally {
      setLoadingRegistry(false)
    }
  }

  function toggleIndex(id: 'official' | 'community', enabled: boolean) {
    persistSettings({ ...settings, [id]: enabled })
  }

  async function addCustom(input: string) {
    const spec = customSourceUrls(input)
    let last: unknown
    for (const url of spec.urls) {
      try {
        const bundle = normalizeCustom(await requestJson(url), spec.repo, url)
        if (settings.custom.some((item) => item.id === bundle.id)) throw new Error('That source is already added')
        setCustomBundles((current) => [...current.filter((item) => item.id !== bundle.id), bundle])
        persistSettings({
          ...settings,
          custom: [...settings.custom, { id: bundle.id, name: bundle.name, repo: bundle.repo, url, enabled: true }],
        })
        setNotice(`Added ${bundle.name}`)
        return
      } catch (error) {
        last = error
      }
    }
    throw last instanceof Error ? last : new Error('Could not read that patch source')
  }

  function toggleCustom(id: string, enabled: boolean) {
    persistSettings({ ...settings, custom: settings.custom.map((item) => (item.id === id ? { ...item, enabled } : item)) })
  }

  function removeCustom(id: string) {
    setCustomBundles((current) => current.filter((item) => item.id !== id))
    persistSettings({ ...settings, custom: settings.custom.filter((item) => item.id !== id) })
  }

  async function selectRepo(fullName: string) {
    const current = sessionRef.current
    if (!current) return
    setBusy(true)
    try {
      await openRepo(current, fullName)
    } finally {
      setBusy(false)
    }
  }

  async function forkRepo() {
    const current = sessionRef.current
    if (!current) return
    setBusy(true)
    try {
      const fullName = await forkUpstream(current.token, current.login)
      const owned = await listRepos(current.token)
      setRepos(owned)
      await openRepo(current, fullName)
      setNotice(`Forked to ${fullName}`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not fork the repository')
    } finally {
      setBusy(false)
    }
  }

  async function refreshRepo() {
    if (demo && demoRef.current) {
      const snap = demoSnapshot(demoRef.current)
      setSnapshot(snap)
      setNotice('Sample repository reloaded')
      return
    }
    const current = sessionRef.current
    if (!current || !repo) return
    await openRepo(current, repo)
  }

  function saveEntry(entry: DraftEntry) {
    const without = draft.filter((item) => item.packageName !== entry.packageName || !entry.packageName)
    const next = [...without.filter((item) => item.appName !== entry.appName || item.sourceName !== entry.sourceName), entry]
    persistDraft(next, repo)
    setNotice(`${entry.displayName} added to the build`)
    setScreen({ id: 'builds' })
  }

  function removeEntry(appName: string, sourceName: string) {
    persistDraft(
      draft.filter((item) => item.appName !== appName || item.sourceName !== sourceName),
      repo,
    )
  }

  function discardDraft() {
    if (!snapshot || !repo) return
    localStorage.removeItem(`draft:${repo}`)
    setDraft(draftFromSnapshot(snapshot))
    setNotice('Reverted to the repository configuration')
  }

  async function push() {
    if (!snapshot) return
    const planned = planCommit(snapshot, draft)
    if (planned.length === 0) return
    setBusy(true)
    try {
      if (demo && demoRef.current) {
        applyDemoCommit(demoRef.current, planned)
        const snap = demoSnapshot(demoRef.current)
        setSnapshot(snap)
        localStorage.removeItem(`draft:${snap.fullName}`)
        setDraft(draftFromSnapshot(snap))
        setNotice('Sample commit stored in this preview')
        return
      }
      const current = sessionRef.current
      if (!current) {
        setScreen({ id: 'signin' })
        return
      }
      await commitFiles(current.token, snapshot.fullName, snapshot.branch, 'Configure auto-build from the Android app', planned)
      localStorage.removeItem(`draft:${snapshot.fullName}`)
      await openRepo(current, snapshot.fullName)
      setNotice('Configuration pushed to GitHub')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not push the configuration')
    } finally {
      setBusy(false)
    }
  }

  async function dispatchDaily(force: boolean) {
    await runDispatch('.github/workflows/patch.yml', { force_full_rebuild: force ? 'true' : 'false' })
  }

  async function dispatchManual(entry: DraftEntry) {
    await runDispatch('.github/workflows/manual-patch.yml', {
      app_name: entry.appName,
      source: entry.sourceName,
      version: '',
      architecture: entry.arches[0] ?? 'arm64-v8a',
      replace_in_release: 'true',
    })
  }

  async function runDispatch(workflow: string, inputs: Record<string, string>) {
    if (!snapshot) return
    setBusy(true)
    try {
      const file = workflow.split('/').pop() ?? workflow
      if (demo && demoRef.current) {
        applyDemoDispatch(demoRef.current, file, inputs)
        setSnapshot(demoSnapshot(demoRef.current))
        setNotice('Sample workflow queued')
        return
      }
      const current = sessionRef.current
      if (!current) {
        setScreen({ id: 'signin' })
        return
      }
      await dispatchWorkflow(current.token, snapshot.fullName, file, snapshot.branch, inputs)
      setNotice('Workflow started')
      const snap = await readRepo(current.token, snapshot.fullName, () => undefined)
      setSnapshot(snap)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not start the workflow')
    } finally {
      setBusy(false)
    }
  }

  async function toggleWorkflow(id: number, enabled: boolean) {
    if (!snapshot) return
    setBusy(true)
    try {
      if (demo && demoRef.current) {
        demoRef.current.workflows = demoRef.current.workflows.map((workflow) =>
          workflow.id === id ? { ...workflow, state: enabled ? 'active' : 'disabled_manually' } : workflow,
        )
        setSnapshot(demoSnapshot(demoRef.current))
        return
      }
      const current = sessionRef.current
      if (!current) return
      await setWorkflowEnabled(current.token, snapshot.fullName, id, enabled)
      const snap = await readRepo(current.token, snapshot.fullName, () => undefined)
      setSnapshot(snap)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update the workflow')
    } finally {
      setBusy(false)
    }
  }

  async function loadReleases() {
    const current = snapshotRef.current
    const parsed = current ? parseGitlabProject(current.workflowYml) : null
    const id = parsed?.id ?? DEFAULT_GITLAB.id
    const path = parsed?.path ?? DEFAULT_GITLAB.path
    setReleasesError(null)
    try {
      setReleases(await loadGitlabReleases(id, path, gitlabRef.current || null))
    } catch (error) {
      setReleases(null)
      setReleasesError(error instanceof Error ? error.message : 'Could not read GitLab releases')
    }
  }

  function setClientId(value: string) {
    setClientIdState(value)
    localStorage.setItem(CLIENT_KEY, value.trim())
  }

  async function setGitlabToken(value: string) {
    const trimmed = value.trim()
    gitlabRef.current = trimmed
    setGitlabTokenState(trimmed)
    if (trimmed) await Bridge.setSecret({ key: GITLAB_KEY, value: trimmed })
    else await Bridge.deleteSecret({ key: GITLAB_KEY })
  }

  const value: Store = {
    registry,
    registryError,
    loadingRegistry,
    installed,
    settings,
    customBundles,
    session,
    demo,
    repo,
    repos,
    snapshot,
    sync,
    syncError,
    draft,
    screen,
    notice,
    busy,
    device,
    clientId,
    gitlabToken,
    releases,
    releasesError,
    enabledIds,
    changes,
    setScreen,
    setClientId,
    setGitlabToken,
    signInWithToken,
    beginDevice,
    cancelDevice,
    useDemo: openDemo,
    signOut,
    refreshIndexes,
    toggleIndex,
    addCustom,
    toggleCustom,
    removeCustom,
    selectRepo,
    forkRepo,
    refreshRepo,
    saveEntry,
    removeEntry,
    discardDraft,
    push,
    dispatchDaily,
    dispatchManual,
    toggleWorkflow,
    loadReleases,
  }

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useApp(): Store {
  const store = useContext(Ctx)
  if (!store) throw new Error('useApp must be used inside AppProvider')
  return store
}

export function mergedBundles(registry: Registry | null, custom: Bundle[]): Bundle[] {
  return [...(registry?.bundles ?? []), ...custom]
}

export function sourceNameFor(snapshot: RemoteSnapshot | null, draft: DraftEntry[], repoName: string | null, fallback: string): string {
  if (snapshot && repoName) {
    const existing = findSourceName(snapshot, repoName)
    if (existing) return existing
  }
  const drafted = draft.find((entry) => repoName && entry.sourceRepo?.toLowerCase() === repoName.toLowerCase())
  if (drafted) return drafted.sourceName
  const used = new Set([...(snapshot ? Object.keys(snapshot.sources) : []), ...draft.map((entry) => entry.sourceName)])
  const base = repoName?.split('/')[1] || fallback
  return uniqueSlug(base, used)
}

export function gitlabTarget(snapshot: RemoteSnapshot | null): { id: string; path: string | null; page: string } {
  const parsed = snapshot ? parseGitlabProject(snapshot.workflowYml) : null
  const id = parsed?.id ?? DEFAULT_GITLAB.id
  const path = parsed?.path ?? DEFAULT_GITLAB.path
  return { id, path, page: releasePage(id, path) }
}

export { london }

function readDraft(snapshot: RemoteSnapshot): DraftEntry[] {
  const raw = localStorage.getItem(`draft:${snapshot.fullName}`)
  if (!raw) return draftFromSnapshot(snapshot)
  try {
    const parsed = JSON.parse(raw) as DraftEntry[]
    if (Array.isArray(parsed)) return parsed
  } catch {
    // Fall back to the files currently on the branch.
  }
  return draftFromSnapshot(snapshot)
}
