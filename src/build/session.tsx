import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  commitFiles,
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
import { applyDemoCommit, applyDemoDispatch, createDemoState, demoSnapshot, type DemoState } from './demo'
import type { DraftEntry, FileChange, RemoteSnapshot } from './model'
import { draftFromSnapshot, planCommit } from './config'
import { Secrets } from './secrets'

const REPO_KEY = 'morphe.github.repo'
const CLIENT_KEY = 'morphe.github.clientId'

interface SessionValue {
  ready: boolean
  demo: boolean
  token: string | null
  profile: Profile | null
  repo: string | null
  repos: RepoChoice[]
  snapshot: RemoteSnapshot | null
  draft: DraftEntry[]
  clientId: string
  busy: string | null
  error: string | null
  setClientId: (value: string) => void
  signInWithToken: (token: string) => Promise<void>
  beginDeviceFlow: (clientId: string) => Promise<DeviceStart>
  finishDeviceFlow: (clientId: string, start: DeviceStart, signal: AbortSignal) => Promise<void>
  signOut: () => Promise<void>
  refreshRepos: () => Promise<void>
  selectRepo: (fullName: string) => Promise<void>
  forkRepo: () => Promise<void>
  saveEntry: (entry: DraftEntry) => void
  removeEntry: (packageName: string) => void
  plannedChanges: () => FileChange[]
  push: (message: string) => Promise<void>
  runWorkflow: (workflow: string, inputs: Record<string, string>) => Promise<void>
  enableWorkflow: (id: number, enabled: boolean) => Promise<void>
  gitlabToken: () => Promise<string | null>
  setGitlabToken: (value: string) => Promise<void>
}

const SessionContext = createContext<SessionValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const demoRef = useRef<DemoState>(createDemoState())
  const snapshotRef = useRef<RemoteSnapshot | null>(null)
  const [ready, setReady] = useState(false)
  const [demo, setDemo] = useState(true)
  const [token, setToken] = useState<string | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [repo, setRepo] = useState<string | null>(null)
  const [repos, setRepos] = useState<RepoChoice[]>([])
  const [snapshot, setSnapshot] = useState<RemoteSnapshot | null>(() => demoSnapshot(demoRef.current))
  const [draft, setDraft] = useState<DraftEntry[]>([])
  const [clientId, setClientIdState] = useState(() => {
    try {
      return localStorage.getItem(CLIENT_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const draftKey = demo || !repo ? 'morphe.autobuilds.draft.preview' : `morphe.autobuilds.draft.${repo}`

  const rememberDraft = useCallback((next: DraftEntry[]) => {
    setDraft(next)
    try {
      localStorage.setItem(draftKey, JSON.stringify(next))
    } catch {
      // The in-memory draft still works for this session.
    }
  }, [draftKey])

  snapshotRef.current = snapshot

  useEffect(() => {
    const current = snapshotRef.current
    if (!current) return
    const key = demo || !repo ? 'morphe.autobuilds.draft.preview' : `morphe.autobuilds.draft.${repo}`
    try {
      const raw = localStorage.getItem(key)
      if (raw) {
        setDraft(JSON.parse(raw) as DraftEntry[])
        return
      }
    } catch {
      // Fall through and copy the repository.
    }
    setDraft(draftFromSnapshot(current))
  }, [demo, repo])

  const loadRepo = useCallback(async (activeToken: string, fullName: string) => {
    setBusy('Reading repository')
    const next = await readRepo(activeToken, fullName, () => undefined)
    setSnapshot(next)
    setRepo(fullName)
    setDemo(false)
    try {
      localStorage.setItem(REPO_KEY, fullName)
    } catch {
      // The selection still applies until the app is closed.
    }
  }, [])

  const adoptToken = useCallback(
    async (value: string) => {
      const nextProfile = await fetchProfile(value)
      await Secrets.setSecret({ key: 'github', value })
      setToken(value)
      setProfile(nextProfile)
      const saved = (() => {
        try {
          return localStorage.getItem(REPO_KEY)
        } catch {
          return null
        }
      })()
      const choices = await listRepos(value)
      setRepos(choices)
      const preferred =
        (saved && choices.find((item) => item.fullName === saved)?.fullName) ||
        choices.find((item) => item.fullName.endsWith('/Morphe-AutoBuilds'))?.fullName ||
        null
      if (preferred) await loadRepo(value, preferred)
      else {
        setDemo(false)
        setSnapshot(null)
        setRepo(null)
      }
    },
    [loadRepo],
  )

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const stored = await Secrets.getSecret({ key: 'github' })
        if (!cancelled && stored.value) await adoptToken(stored.value)
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not restore GitHub sign-in')
      } finally {
        if (!cancelled) {
          setBusy(null)
          setReady(true)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [adoptToken])

  const setClientId = useCallback((value: string) => {
    setClientIdState(value)
    try {
      localStorage.setItem(CLIENT_KEY, value)
    } catch {
      // The field still holds the id for this session.
    }
  }, [])

  const signInWithToken = useCallback(
    async (value: string) => {
      setError(null)
      setBusy('Signing in')
      try {
        await adoptToken(value.trim())
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'GitHub rejected that token')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [adoptToken],
  )

  const beginDeviceFlow = useCallback(async (id: string) => {
    setError(null)
    return startDeviceFlow(id.trim())
  }, [])

  const finishDeviceFlow = useCallback(
    async (id: string, start: DeviceStart, signal: AbortSignal) => {
      setBusy('Waiting for GitHub')
      try {
        const access = await pollDeviceFlow(id.trim(), start, signal)
        await adoptToken(access)
      } catch (cause) {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : 'Device sign-in failed')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [adoptToken],
  )

  const signOut = useCallback(async () => {
    await Secrets.deleteSecret({ key: 'github' })
    setToken(null)
    setProfile(null)
    setRepo(null)
    setRepos([])
    setDemo(true)
    demoRef.current = createDemoState()
    setSnapshot(demoSnapshot(demoRef.current))
    try {
      localStorage.removeItem(REPO_KEY)
    } catch {
      // Signed out in memory either way.
    }
  }, [])

  const refreshRepos = useCallback(async () => {
    if (!token) return
    setRepos(await listRepos(token))
  }, [token])

  const selectRepo = useCallback(
    async (fullName: string) => {
      if (!token) return
      setError(null)
      setBusy('Reading repository')
      try {
        await loadRepo(token, fullName)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not read that repository')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [loadRepo, token],
  )

  const forkRepo = useCallback(async () => {
    if (!token || !profile) return
    setError(null)
    setBusy('Forking repository')
    try {
      const fullName = await forkUpstream(token, profile.login)
      await loadRepo(token, fullName)
      setRepos(await listRepos(token))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not fork the repository')
      throw cause
    } finally {
      setBusy(null)
    }
  }, [loadRepo, profile, token])

  const saveEntry = useCallback(
    (entry: DraftEntry) => {
      rememberDraft([...draft.filter((item) => item.packageName !== entry.packageName), entry])
    },
    [draft, rememberDraft],
  )

  const removeEntry = useCallback(
    (packageName: string) => {
      rememberDraft(draft.filter((item) => item.packageName !== packageName))
    },
    [draft, rememberDraft],
  )

  const plannedChanges = useCallback(() => {
    if (!snapshot) return []
    return planCommit(snapshot, draft)
  }, [draft, snapshot])

  const push = useCallback(
    async (message: string) => {
      if (!snapshot) throw new Error('No repository is loaded')
      const changes = planCommit(snapshot, draft)
      if (changes.length === 0) throw new Error('Nothing has changed')
      setError(null)
      setBusy('Pushing configuration')
      try {
        if (demo || !token || !repo) {
          applyDemoCommit(demoRef.current, changes)
          setSnapshot(demoSnapshot(demoRef.current))
          return
        }
        await commitFiles(token, repo, snapshot.branch, message, changes)
        await loadRepo(token, repo)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'The commit failed')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [demo, draft, loadRepo, repo, snapshot, token],
  )

  const runWorkflow = useCallback(
    async (workflow: string, inputs: Record<string, string>) => {
      setError(null)
      setBusy('Starting workflow')
      try {
        if (demo || !token || !repo || !snapshot) {
          applyDemoDispatch(demoRef.current, workflow, inputs)
          setSnapshot(demoSnapshot(demoRef.current))
          return
        }
        await dispatchWorkflow(token, repo, workflow, snapshot.branch, inputs)
        await loadRepo(token, repo)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not start the workflow')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [demo, loadRepo, repo, snapshot, token],
  )

  const enableWorkflow = useCallback(
    async (id: number, enabled: boolean) => {
      if (!snapshot) return
      setError(null)
      if (demo || !token || !repo) {
        demoRef.current.workflows = demoRef.current.workflows.map((workflow) =>
          workflow.id === id ? { ...workflow, state: enabled ? 'active' : 'disabled_manually' } : workflow,
        )
        setSnapshot(demoSnapshot(demoRef.current))
        return
      }
      setBusy(enabled ? 'Enabling workflow' : 'Disabling workflow')
      try {
        await setWorkflowEnabled(token, repo, id, enabled)
        await loadRepo(token, repo)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not change the workflow')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [demo, loadRepo, repo, snapshot, token],
  )

  const gitlabToken = useCallback(async () => (await Secrets.getSecret({ key: 'gitlab' })).value, [])

  const setGitlabToken = useCallback(async (value: string) => {
    if (value.trim()) await Secrets.setSecret({ key: 'gitlab', value: value.trim() })
    else await Secrets.deleteSecret({ key: 'gitlab' })
  }, [])

  const value = useMemo<SessionValue>(
    () => ({
      ready,
      demo,
      token,
      profile,
      repo,
      repos,
      snapshot,
      draft,
      clientId,
      busy,
      error,
      setClientId,
      signInWithToken,
      beginDeviceFlow,
      finishDeviceFlow,
      signOut,
      refreshRepos,
      selectRepo,
      forkRepo,
      saveEntry,
      removeEntry,
      plannedChanges,
      push,
      runWorkflow,
      enableWorkflow,
      gitlabToken,
      setGitlabToken,
    }),
    [
      ready,
      demo,
      token,
      profile,
      repo,
      repos,
      snapshot,
      draft,
      clientId,
      busy,
      error,
      setClientId,
      signInWithToken,
      beginDeviceFlow,
      finishDeviceFlow,
      signOut,
      refreshRepos,
      selectRepo,
      forkRepo,
      saveEntry,
      removeEntry,
      plannedChanges,
      push,
      runWorkflow,
      enableWorkflow,
      gitlabToken,
      setGitlabToken,
    ],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession must be used inside SessionProvider')
  return value
}
