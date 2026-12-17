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
  GithubReauthError,
  grantFromAccessToken,
  grantNeedsRefresh,
  listRepos,
  parseStoredGrant,
  pollDeviceFlow,
  readRepo,
  refreshGithubGrant,
  refreshTokenExpired,
  serializeGrant,
  setActionsSecret,
  setWorkflowEnabled,
  startDeviceFlow,
  type DeviceStart,
  type GithubGrant,
  type Profile,
  type RepoChoice,
} from './github'
import type { DraftEntry, FileChange, RemoteSnapshot } from './model'
import { draftFromSnapshot, gitlabProjectChanges, planCommit } from './config'
import { createReleaseProject, listOwnedProjects, type GitlabProject } from './gitlab'
import { Secrets } from './secrets'

const REPO_KEY = 'morphe.github.repo'
const CLIENT_KEY = 'morphe.github.clientId'

const LOCAL_DRAFT_KEY = 'morphe.autobuilds.draft.local'
const PREVIEW_DRAFT_KEY = 'morphe.autobuilds.draft.preview'

interface SessionValue {
  ready: boolean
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
  listGitlabProjects: () => Promise<GitlabProject[]>
  createGitlabReleaseProject: (name: string) => Promise<string>
  configureGitlabRelease: (project: { id: string; path: string }) => Promise<string>
}

const SessionContext = createContext<SessionValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const snapshotRef = useRef<RemoteSnapshot | null>(null)
  const grantRef = useRef<GithubGrant | null>(null)
  const refreshFlight = useRef<Promise<string> | null>(null)
  const clientIdRef = useRef('')
  const [ready, setReady] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [repo, setRepo] = useState<string | null>(null)
  const [repos, setRepos] = useState<RepoChoice[]>([])
  const [snapshot, setSnapshot] = useState<RemoteSnapshot | null>(null)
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
  clientIdRef.current = clientId

  const draftKey = repo ? `morphe.autobuilds.draft.${repo}` : LOCAL_DRAFT_KEY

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
    try {
      localStorage.removeItem(PREVIEW_DRAFT_KEY)
    } catch {
      // The old preview draft is unused either way.
    }
  }, [])

  useEffect(() => {
    const key = repo ? `morphe.autobuilds.draft.${repo}` : LOCAL_DRAFT_KEY
    try {
      const raw = localStorage.getItem(key)
      if (raw) {
        setDraft(JSON.parse(raw) as DraftEntry[])
        return
      }
    } catch {
      // Fall through and copy the repository, or start empty.
    }
    const current = snapshotRef.current
    if (repo && current) setDraft(draftFromSnapshot(current))
    else if (!repo) setDraft([])
  }, [repo, snapshot])

  const loadRepo = useCallback(async (activeToken: string, fullName: string) => {
    setBusy('Reading repository')
    const next = await readRepo(activeToken, fullName, () => undefined)
    setSnapshot(next)
    setRepo(fullName)
    try {
      localStorage.setItem(REPO_KEY, fullName)
    } catch {
      // The selection still applies until the app is closed.
    }
  }, [])

  const clearGithub = useCallback(async () => {
    grantRef.current = null
    await Secrets.deleteSecret({ key: 'github' })
    setToken(null)
    setProfile(null)
    setRepo(null)
    setRepos([])
    setSnapshot(null)
    try {
      localStorage.removeItem(REPO_KEY)
    } catch {
      // Signed out in memory either way.
    }
  }, [])

  const ensureAccess = useCallback(async (): Promise<string> => {
    if (refreshFlight.current) return refreshFlight.current
    const pending = (async () => {
      const grant = grantRef.current
      if (!grant) throw new Error('Sign in and choose a repository first.')
      const now = Date.now()
      if (!grantNeedsRefresh(grant, now)) return grant.accessToken
      if (refreshTokenExpired(grant, now) || !grant.refreshToken) throw new GithubReauthError()
      const id = (grant.clientId || clientIdRef.current).trim()
      if (!id) throw new GithubReauthError('Add the OAuth client id in Settings, then sign in again.')
      try {
        const next = await refreshGithubGrant(id, grant.refreshToken, now)
        grantRef.current = next
        setToken(next.accessToken)
        await Secrets.setSecret({ key: 'github', value: serializeGrant(next) })
        return next.accessToken
      } catch (cause) {
        if (cause instanceof GithubReauthError) throw cause
        if (grant.accessExpiresAt != null && now >= grant.accessExpiresAt) throw cause
        return grant.accessToken
      }
    })()
    refreshFlight.current = pending
    try {
      return await pending
    } catch (cause) {
      if (cause instanceof GithubReauthError) await clearGithub()
      throw cause
    } finally {
      if (refreshFlight.current === pending) refreshFlight.current = null
    }
  }, [clearGithub])

  const adoptGrant = useCallback(
    async (grant: GithubGrant) => {
      grantRef.current = grant
      await Secrets.setSecret({ key: 'github', value: serializeGrant(grant) })
      const nextProfile = await fetchProfile(grant.accessToken)
      setToken(grant.accessToken)
      setProfile(nextProfile)
      const saved = (() => {
        try {
          return localStorage.getItem(REPO_KEY)
        } catch {
          return null
        }
      })()
      const choices = await listRepos(grant.accessToken)
      setRepos(choices)
      const preferred =
        (saved && choices.find((item) => item.fullName === saved)?.fullName) ||
        choices.find((item) => item.fullName.endsWith('/Morphe-AutoBuilds'))?.fullName ||
        null
      if (preferred) await loadRepo(grant.accessToken, preferred)
      else {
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
        if (cancelled || !stored.value) return
        grantRef.current = parseStoredGrant(stored.value)
        await ensureAccess()
        if (!cancelled && grantRef.current) await adoptGrant(grantRef.current)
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
  }, [adoptGrant, ensureAccess])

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
        await adoptGrant(grantFromAccessToken(value.trim()))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'GitHub rejected that token')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [adoptGrant],
  )

  const beginDeviceFlow = useCallback(async (id: string) => {
    setError(null)
    return startDeviceFlow(id.trim())
  }, [])

  const finishDeviceFlow = useCallback(
    async (id: string, start: DeviceStart, signal: AbortSignal) => {
      setBusy('Waiting for GitHub')
      try {
        const grant = await pollDeviceFlow(id.trim(), start, signal)
        await adoptGrant(grant)
      } catch (cause) {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : 'Device sign-in failed')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [adoptGrant],
  )

  const signOut = useCallback(async () => {
    refreshFlight.current = null
    await clearGithub()
  }, [clearGithub])

  const refreshRepos = useCallback(async () => {
    if (!grantRef.current) return
    setRepos(await listRepos(await ensureAccess()))
  }, [ensureAccess])

  const selectRepo = useCallback(
    async (fullName: string) => {
      if (!grantRef.current) return
      setError(null)
      setBusy('Reading repository')
      try {
        await loadRepo(await ensureAccess(), fullName)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not read that repository')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [ensureAccess, loadRepo],
  )

  const forkRepo = useCallback(async () => {
    if (!grantRef.current || !profile) return
    setError(null)
    setBusy('Forking repository')
    try {
      const access = await ensureAccess()
      const fullName = await forkUpstream(access, profile.login)
      await loadRepo(access, fullName)
      setRepos(await listRepos(access))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not fork the repository')
      throw cause
    } finally {
      setBusy(null)
    }
  }, [ensureAccess, loadRepo, profile])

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
      if (!grantRef.current || !repo) throw new Error('Sign in and choose a repository first.')
      if (changes.length === 0) throw new Error('Nothing has changed')
      setError(null)
      setBusy('Pushing configuration')
      try {
        const access = await ensureAccess()
        await commitFiles(access, repo, snapshot.branch, message, changes)
        await loadRepo(access, repo)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'The commit failed')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [draft, ensureAccess, loadRepo, repo, snapshot],
  )

  const runWorkflow = useCallback(
    async (workflow: string, inputs: Record<string, string>) => {
      if (!grantRef.current || !repo || !snapshot) throw new Error('Sign in and choose a repository first.')
      setError(null)
      setBusy('Starting workflow')
      try {
        const access = await ensureAccess()
        await dispatchWorkflow(access, repo, workflow, snapshot.branch, inputs)
        await loadRepo(access, repo)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not start the workflow')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [ensureAccess, loadRepo, repo, snapshot],
  )

  const enableWorkflow = useCallback(
    async (id: number, enabled: boolean) => {
      if (!snapshot || !grantRef.current || !repo) throw new Error('Sign in and choose a repository first.')
      setError(null)
      setBusy(enabled ? 'Enabling workflow' : 'Disabling workflow')
      try {
        const access = await ensureAccess()
        await setWorkflowEnabled(access, repo, id, enabled)
        await loadRepo(access, repo)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not change the workflow')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [ensureAccess, loadRepo, repo, snapshot],
  )

  const gitlabToken = useCallback(async () => (await Secrets.getSecret({ key: 'gitlab' })).value, [])

  const setGitlabToken = useCallback(async (value: string) => {
    if (value.trim()) await Secrets.setSecret({ key: 'gitlab', value: value.trim() })
    else await Secrets.deleteSecret({ key: 'gitlab' })
  }, [])

  const applyGitlabProject = useCallback(
    async (project: { id: string; path: string }, importing: boolean) => {
      if (!grantRef.current || !repo || !snapshot) throw new Error('Sign in and choose a repository first.')
      const gitlab = await gitlabToken()
      if (!gitlab) throw new Error('Save a GitLab token with the api scope first.')
      const access = await ensureAccess()
      const changes = gitlabProjectChanges(snapshot.workflowFiles, project)
      if (changes.length > 0) {
        setBusy('Writing the release project')
        await commitFiles(access, repo, snapshot.branch, `Publish releases to ${project.path}`, changes)
      }
      setBusy('Saving the GitLab token to GitHub')
      await setActionsSecret(access, repo, 'GITLAB_TOKEN', gitlab)
      await loadRepo(access, repo)
      return importing
        ? `Release project ${project.path} is saved. GitLab is still importing the repository.`
        : `Releases will publish to ${project.path}.`
    },
    [ensureAccess, gitlabToken, loadRepo, repo, snapshot],
  )

  const listGitlabProjects = useCallback(async () => {
    const gitlab = await gitlabToken()
    if (!gitlab) throw new Error('Save a GitLab token with the api scope first.')
    return listOwnedProjects(gitlab)
  }, [gitlabToken])

  const createGitlabReleaseProject = useCallback(
    async (name: string) => {
      if (!grantRef.current || !repo || !snapshot) throw new Error('Sign in and choose a repository first.')
      const gitlab = await gitlabToken()
      if (!gitlab) throw new Error('Save a GitLab token with the api scope first.')
      setError(null)
      setBusy('Creating the GitLab project')
      try {
        const access = await ensureAccess()
        const created = await createReleaseProject(gitlab, name, {
          fullName: repo,
          isPrivate: snapshot.isPrivate,
          githubToken: access,
        })
        return await applyGitlabProject(
          { id: String(created.id), path: created.pathWithNamespace },
          created.importing,
        )
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not create the GitLab project')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [applyGitlabProject, ensureAccess, repo, snapshot],
  )

  const configureGitlabRelease = useCallback(
    async (project: { id: string; path: string }) => {
      setError(null)
      setBusy('Saving the release project')
      try {
        return await applyGitlabProject(project, false)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not save the release project')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [applyGitlabProject],
  )

  const value = useMemo<SessionValue>(
    () => ({
      ready,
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
      listGitlabProjects,
      createGitlabReleaseProject,
      configureGitlabRelease,
    }),
    [
      ready,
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
      listGitlabProjects,
      createGitlabReleaseProject,
      configureGitlabRelease,
    ],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession must be used inside SessionProvider')
  return value
}
