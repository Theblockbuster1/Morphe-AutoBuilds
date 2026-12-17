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
  setActionsSecret,
  setWorkflowEnabled,
  startDeviceFlow,
  type DeviceStart,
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
    setSnapshot(null)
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
      if (!token || !repo) throw new Error('Sign in and choose a repository first.')
      if (changes.length === 0) throw new Error('Nothing has changed')
      setError(null)
      setBusy('Pushing configuration')
      try {
        await commitFiles(token, repo, snapshot.branch, message, changes)
        await loadRepo(token, repo)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'The commit failed')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [draft, loadRepo, repo, snapshot, token],
  )

  const runWorkflow = useCallback(
    async (workflow: string, inputs: Record<string, string>) => {
      if (!token || !repo || !snapshot) throw new Error('Sign in and choose a repository first.')
      setError(null)
      setBusy('Starting workflow')
      try {
        await dispatchWorkflow(token, repo, workflow, snapshot.branch, inputs)
        await loadRepo(token, repo)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not start the workflow')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [loadRepo, repo, snapshot, token],
  )

  const enableWorkflow = useCallback(
    async (id: number, enabled: boolean) => {
      if (!snapshot || !token || !repo) throw new Error('Sign in and choose a repository first.')
      setError(null)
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
    [loadRepo, repo, snapshot, token],
  )

  const gitlabToken = useCallback(async () => (await Secrets.getSecret({ key: 'gitlab' })).value, [])

  const setGitlabToken = useCallback(async (value: string) => {
    if (value.trim()) await Secrets.setSecret({ key: 'gitlab', value: value.trim() })
    else await Secrets.deleteSecret({ key: 'gitlab' })
  }, [])

  const applyGitlabProject = useCallback(
    async (project: { id: string; path: string }, importing: boolean) => {
      if (!token || !repo || !snapshot) throw new Error('Sign in and choose a repository first.')
      const gitlab = await gitlabToken()
      if (!gitlab) throw new Error('Save a GitLab token with the api scope first.')
      const changes = gitlabProjectChanges(snapshot.workflowFiles, project)
      if (changes.length > 0) {
        setBusy('Writing the release project')
        await commitFiles(token, repo, snapshot.branch, `Publish releases to ${project.path}`, changes)
      }
      setBusy('Saving the GitLab token to GitHub')
      await setActionsSecret(token, repo, 'GITLAB_TOKEN', gitlab)
      await loadRepo(token, repo)
      return importing
        ? `Release project ${project.path} is saved. GitLab is still importing the repository.`
        : `Releases will publish to ${project.path}.`
    },
    [gitlabToken, loadRepo, repo, snapshot, token],
  )

  const listGitlabProjects = useCallback(async () => {
    const gitlab = await gitlabToken()
    if (!gitlab) throw new Error('Save a GitLab token with the api scope first.')
    return listOwnedProjects(gitlab)
  }, [gitlabToken])

  const createGitlabReleaseProject = useCallback(
    async (name: string) => {
      if (!token || !repo || !snapshot) throw new Error('Sign in and choose a repository first.')
      const gitlab = await gitlabToken()
      if (!gitlab) throw new Error('Save a GitLab token with the api scope first.')
      setError(null)
      setBusy('Creating the GitLab project')
      try {
        const created = await createReleaseProject(gitlab, name, {
          fullName: repo,
          isPrivate: snapshot.isPrivate,
          githubToken: token,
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
    [applyGitlabProject, repo, snapshot, token],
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
