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
  githubClientId,
  grantFromAccessToken,
  grantNeedsRefresh,
  isRepoNotFound,
  listRepos,
  lookupRepo,
  parseStoredGrant,
  repositoryCatalogOpen,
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
import { draftFromSnapshot, gitlabProjectChanges, planCommit, unifyDraftSources } from './config'
import { reconcileDraftHosts } from './source'
import {
  createProjectAccessToken,
  createReleaseProject,
  fetchGitlabUser,
  gitlabClientId as resolveGitlabClientId,
  GitlabReauthError,
  grantFromAccessToken as gitlabGrantFromToken,
  grantNeedsRefresh as gitlabNeedsRefresh,
  listOwnedProjects,
  parseStoredGrant as parseGitlabGrant,
  pollGitlabDeviceFlow,
  refreshGitlabGrant,
  serializeGrant as serializeGitlabGrant,
  startGitlabDeviceFlow,
  type GitlabDeviceStart,
  type GitlabGrant,
  type GitlabProject,
  type GitlabUser,
} from './gitlab'
import { Secrets } from './secrets'

const REPO_KEY = 'morphe.github.repo'
const CLIENT_KEY = 'morphe.github.clientId'
const GITLAB_CLIENT_KEY = 'morphe.gitlab.clientId'

const LOCAL_DRAFT_KEY = 'morphe.autobuilds.draft.local'
const PREVIEW_DRAFT_KEY = 'morphe.autobuilds.draft.preview'

interface SessionValue {
  ready: boolean
  token: string | null
  profile: Profile | null
  repo: string | null
  repos: RepoChoice[]
  /** Saved repository could not be opened, so the account list is showing. */
  missingRepo: string | null
  /** Full repository list and Fork. Closed while a chosen repository is open. */
  catalogOpen: boolean
  /** Sign-in is still deciding which repository to open. */
  resolving: boolean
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
  browseRepos: () => Promise<void>
  selectRepo: (fullName: string) => Promise<void>
  forkRepo: () => Promise<void>
  saveEntry: (entry: DraftEntry) => void
  reconcileHosts: (bundles: { repo: string }[]) => void
  removeEntry: (packageName: string) => void
  plannedChanges: () => FileChange[]
  push: (message: string) => Promise<void>
  runWorkflow: (workflow: string, inputs: Record<string, string>) => Promise<void>
  enableWorkflow: (id: number, enabled: boolean) => Promise<void>
  gitlabUser: GitlabUser | null
  gitlabSignedIn: boolean
  gitlabClientId: string
  setGitlabClientId: (value: string) => void
  beginGitlabDeviceFlow: (clientId: string) => Promise<GitlabDeviceStart>
  finishGitlabDeviceFlow: (clientId: string, start: GitlabDeviceStart, signal: AbortSignal) => Promise<void>
  signOutGitlab: () => Promise<void>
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
  const repoLoad = useRef(0)
  const gitlabGrantRef = useRef<GitlabGrant | null>(null)
  const gitlabRefreshFlight = useRef<Promise<string | null> | null>(null)
  const clientIdRef = useRef('')
  const [ready, setReady] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [repo, setRepo] = useState<string | null>(null)
  const [repos, setRepos] = useState<RepoChoice[]>([])
  const [missingRepo, setMissingRepo] = useState<string | null>(null)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [snapshot, setSnapshot] = useState<RemoteSnapshot | null>(null)
  const [draft, setDraft] = useState<DraftEntry[]>([])
  const [clientId, setClientIdState] = useState(() => {
    try {
      return githubClientId(localStorage.getItem(CLIENT_KEY))
    } catch {
      return githubClientId(null)
    }
  })
  const [gitlabUser, setGitlabUser] = useState<GitlabUser | null>(null)
  const [gitlabSignedIn, setGitlabSignedIn] = useState(false)
  const [gitlabClientId, setGitlabClientIdState] = useState(() => {
    try {
      return resolveGitlabClientId(localStorage.getItem(GITLAB_CLIENT_KEY))
    } catch {
      return resolveGitlabClientId(null)
    }
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  clientIdRef.current = clientId

  const draftKey = repo ? `morphe.autobuilds.draft.${repo}` : LOCAL_DRAFT_KEY

  const rememberDraft = useCallback((next: DraftEntry[]) => {
    const unified = unifyDraftSources(snapshotRef.current, next)
    setDraft(unified)
    try {
      localStorage.setItem(draftKey, JSON.stringify(unified))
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
        const parsed = JSON.parse(raw) as DraftEntry[]
        const unified = unifyDraftSources(snapshotRef.current, parsed)
        setDraft(unified)
        if (unified !== parsed) {
          try {
            localStorage.setItem(key, JSON.stringify(unified))
          } catch {
            // The corrected draft is still in memory for this session.
          }
        }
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
    const generation = ++repoLoad.current
    setRepo(fullName)
    try {
      localStorage.setItem(REPO_KEY, fullName)
    } catch {
      // The selection still applies until the app is closed.
    }
    setBusy('Reading repository')
    try {
      const next = await readRepo(activeToken, fullName, (done, total) => {
        if (generation !== repoLoad.current) return
        if (done === 0 || done === total || done % 20 === 0) {
          setBusy(total > 0 ? `Reading files ${done} of ${total}` : 'Reading repository')
        }
      })
      if (generation !== repoLoad.current) return
      setSnapshot(next)
    } finally {
      if (generation === repoLoad.current) setBusy(null)
    }
  }, [])

  const clearGithub = useCallback(async () => {
    grantRef.current = null
    await Secrets.deleteSecret({ key: 'github' })
    setToken(null)
    setProfile(null)
    setRepo(null)
    setRepos([])
    setMissingRepo(null)
    setCatalogOpen(false)
    setResolving(false)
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
      const id = grant.clientId || githubClientId(clientIdRef.current)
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
      setResolving(true)
      setCatalogOpen(false)
      try {
        if (saved) {
          setBusy('Opening repository')
          const found = await lookupRepo(grant.accessToken, saved)
          if (found) {
            setMissingRepo(null)
            setRepos([found])
            setCatalogOpen(repositoryCatalogOpen({ savedRepo: saved, savedRepoFound: true, requested: false }))
            await loadRepo(grant.accessToken, found.fullName)
            return
          }
          setMissingRepo(saved)
          setRepo(null)
          setSnapshot(null)
        } else {
          setMissingRepo(null)
        }
        setBusy('Loading repositories')
        const choices = await listRepos(grant.accessToken, nextProfile.login)
        setRepos(choices)
        setCatalogOpen(repositoryCatalogOpen({ savedRepo: saved, savedRepoFound: false, requested: false }))
        if (!saved) {
          const preferred = choices.find((item) => item.fullName.endsWith('/Morphe-AutoBuilds'))?.fullName ?? null
          if (preferred) await loadRepo(grant.accessToken, preferred)
          else {
            setSnapshot(null)
            setRepo(null)
          }
        }
      } finally {
        setResolving(false)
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

  const setGitlabClientId = useCallback((value: string) => {
    setGitlabClientIdState(value)
    try {
      localStorage.setItem(GITLAB_CLIENT_KEY, value.trim())
    } catch {
      // The field still holds the id for this session.
    }
  }, [])

  const persistGitlab = useCallback(async (grant: GitlabGrant) => {
    gitlabGrantRef.current = grant
    setGitlabSignedIn(true)
    await Secrets.setSecret({ key: 'gitlab', value: serializeGitlabGrant(grant) })
  }, [])

  const clearGitlab = useCallback(async () => {
    gitlabGrantRef.current = null
    setGitlabUser(null)
    setGitlabSignedIn(false)
    await Secrets.deleteSecret({ key: 'gitlab' })
  }, [])

  const ensureGitlab = useCallback(async (): Promise<string | null> => {
    if (gitlabRefreshFlight.current) return gitlabRefreshFlight.current
    const run = (async () => {
      const grant = gitlabGrantRef.current
      if (!grant) return null
      if (!gitlabNeedsRefresh(grant, Date.now())) return grant.accessToken
      if (!grant.refreshToken || !grant.clientId) throw new GitlabReauthError()
      const refreshed = await refreshGitlabGrant(grant.clientId, grant.refreshToken)
      await persistGitlab(refreshed)
      return refreshed.accessToken
    })()
    gitlabRefreshFlight.current = run
    try {
      return await run
    } catch (error) {
      if (error instanceof GitlabReauthError) await clearGitlab()
      throw error
    } finally {
      gitlabRefreshFlight.current = null
    }
  }, [clearGitlab, persistGitlab])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const stored = await Secrets.getSecret({ key: 'gitlab' })
        if (!stored.value || cancelled) return
        gitlabGrantRef.current = parseGitlabGrant(stored.value)
        setGitlabSignedIn(true)
        const access = await ensureGitlab()
        if (!access || cancelled) return
        setGitlabUser(await fetchGitlabUser(access))
      } catch (error) {
        // A network failure keeps the saved sign-in. Only an expired grant signs GitLab out.
        if (!cancelled && error instanceof GitlabReauthError) {
          gitlabGrantRef.current = null
          setGitlabUser(null)
          setGitlabSignedIn(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [ensureGitlab])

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
    setBusy('Starting GitHub sign-in')
    try {
      return await startDeviceFlow(id.trim())
    } catch (cause) {
      setBusy(null)
      throw cause
    }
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

  const browseRepos = useCallback(async () => {
    if (!grantRef.current) return
    setCatalogOpen(true)
    setError(null)
    setBusy('Loading repositories')
    try {
      setRepos(await listRepos(await ensureAccess(), profile?.login))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load repositories')
      throw cause
    } finally {
      setBusy(null)
    }
  }, [ensureAccess, profile?.login])

  const selectRepo = useCallback(
    async (fullName: string) => {
      if (!grantRef.current) return
      if (fullName === repo && snapshotRef.current?.fullName === fullName) {
        setMissingRepo(null)
        setCatalogOpen(false)
        setError(null)
        return
      }
      setError(null)
      try {
        await loadRepo(await ensureAccess(), fullName)
        setMissingRepo(null)
        setCatalogOpen(false)
      } catch (cause) {
        if (isRepoNotFound(cause)) {
          setMissingRepo(fullName)
          setCatalogOpen(true)
          setError(null)
          setBusy('Loading repositories')
          try {
            setRepos(await listRepos(await ensureAccess(), profile?.login))
          } catch (listCause) {
            setError(listCause instanceof Error ? listCause.message : 'Could not load repositories')
          } finally {
            setBusy(null)
          }
          return
        }
        setError(cause instanceof Error ? cause.message : 'Could not read that repository')
        throw cause
      }
    },
    [ensureAccess, loadRepo, profile?.login, repo],
  )

  const forkRepo = useCallback(async () => {
    if (!grantRef.current || !profile) return
    setError(null)
    setBusy('Forking repository')
    try {
      const access = await ensureAccess()
      const fullName = await forkUpstream(access, profile.login)
      await loadRepo(access, fullName)
      setMissingRepo(null)
      setCatalogOpen(false)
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

  const reconcileHosts = useCallback(
    (bundles: { repo: string }[]) => {
      setDraft((current) => {
        const next = reconcileDraftHosts(current, bundles)
        if (next === current) return current
        const unified = unifyDraftSources(snapshotRef.current, next)
        try {
          localStorage.setItem(draftKey, JSON.stringify(unified))
        } catch {
          // The corrected draft is still in memory for this session.
        }
        return unified
      })
    },
    [draftKey],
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

  const gitlabToken = useCallback(async () => ensureGitlab(), [ensureGitlab])

  const setGitlabToken = useCallback(
    async (value: string) => {
      const trimmed = value.trim()
      if (!trimmed) {
        await clearGitlab()
        return
      }
      await persistGitlab(gitlabGrantFromToken(trimmed))
      try {
        setGitlabUser(await fetchGitlabUser(trimmed))
      } catch {
        setGitlabUser(null)
      }
    },
    [clearGitlab, persistGitlab],
  )

  const beginGitlabDeviceFlow = useCallback(async (id: string) => {
    const trimmed = resolveGitlabClientId(id)
    setGitlabClientId(trimmed)
    setError(null)
    setBusy('Starting GitLab sign-in')
    try {
      return await startGitlabDeviceFlow(trimmed)
    } catch (cause) {
      setBusy(null)
      throw cause
    }
  }, [setGitlabClientId])

  const finishGitlabDeviceFlow = useCallback(
    async (id: string, start: GitlabDeviceStart, signal: AbortSignal) => {
      setError(null)
      setBusy('Waiting for GitLab')
      try {
        const grant = await pollGitlabDeviceFlow(id.trim(), start, signal)
        await persistGitlab(grant)
        setGitlabUser(await fetchGitlabUser(grant.accessToken))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'GitLab sign-in failed')
        throw cause
      } finally {
        setBusy(null)
      }
    },
    [persistGitlab],
  )

  const signOutGitlab = useCallback(async () => {
    await clearGitlab()
  }, [clearGitlab])

  const applyGitlabProject = useCallback(
    async (project: { id: string; path: string }, importing: boolean) => {
      if (!grantRef.current || !repo || !snapshot) throw new Error('Sign in and choose a repository first.')
      const gitlab = await ensureGitlab()
      const grant = gitlabGrantRef.current
      if (!gitlab || !grant) throw new Error('Sign in to GitLab, or save a personal access token, first.')
      const access = await ensureAccess()
      const changes = gitlabProjectChanges(snapshot.workflowFiles, project)
      if (changes.length > 0) {
        setBusy('Writing the release project')
        await commitFiles(access, repo, snapshot.branch, `Publish releases to ${project.path}`, changes)
      }
      setBusy(grant.kind === 'oauth' ? 'Creating a project access token' : 'Saving the GitLab token to GitHub')
      const secret = grant.kind === 'oauth' ? await createProjectAccessToken(gitlab, project.id) : gitlab
      await setActionsSecret(access, repo, 'GITLAB_TOKEN', secret)
      await loadRepo(access, repo)
      const published = importing
        ? `Release project ${project.path} is saved. GitLab is still importing the repository.`
        : `Releases will publish to ${project.path}.`
      return grant.kind === 'oauth' ? `${published} GitHub Actions will use a project access token.` : published
    },
    [ensureAccess, ensureGitlab, loadRepo, repo, snapshot],
  )

  const listGitlabProjects = useCallback(async () => {
    const gitlab = await ensureGitlab()
    if (!gitlab) throw new Error('Sign in to GitLab, or save a personal access token, first.')
    return listOwnedProjects(gitlab)
  }, [ensureGitlab])

  const createGitlabReleaseProject = useCallback(
    async (name: string) => {
      if (!grantRef.current || !repo || !snapshot) throw new Error('Sign in and choose a repository first.')
      const gitlab = await ensureGitlab()
      if (!gitlab) throw new Error('Sign in to GitLab, or save a personal access token, first.')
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
    [applyGitlabProject, ensureGitlab, repo, snapshot],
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
      missingRepo,
      catalogOpen,
      resolving,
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
      browseRepos,
      selectRepo,
      forkRepo,
      saveEntry,
      reconcileHosts,
      removeEntry,
      plannedChanges,
      push,
      runWorkflow,
      enableWorkflow,
      gitlabUser,
      gitlabSignedIn,
      gitlabClientId,
      setGitlabClientId,
      beginGitlabDeviceFlow,
      finishGitlabDeviceFlow,
      signOutGitlab,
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
      missingRepo,
      catalogOpen,
      resolving,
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
      browseRepos,
      selectRepo,
      forkRepo,
      saveEntry,
      reconcileHosts,
      removeEntry,
      plannedChanges,
      push,
      runWorkflow,
      enableWorkflow,
      gitlabUser,
      gitlabSignedIn,
      gitlabClientId,
      setGitlabClientId,
      beginGitlabDeviceFlow,
      finishGitlabDeviceFlow,
      signOutGitlab,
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
