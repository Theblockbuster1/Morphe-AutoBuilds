import { useState } from 'react'
import { githubClientId, visibleRepos, type DeviceStart } from '@/build/github'
import { UPSTREAM_REPO } from '@/build/model'
import { useSession } from '@/build/session'
import { GitlabSection } from '@/screens/GitlabSection'
import { DeviceSignIn } from '@/screens/DeviceSignIn'
import { Button, Card, ListItem, TextField } from '@/ui/primitives'
import { Icon } from '@/ui/icons'
import { SectionHeader } from '@/ui/layout'
import { useSnackbar } from '@/ui/primitives'

export function AccountSection() {
  const session = useSession()
  const { show } = useSnackbar()
  const [token, setToken] = useState('')
  const [query, setQuery] = useState('')
  const [device, setDevice] = useState<DeviceStart | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const githubBusy = session.busy === 'Starting GitHub sign-in' || session.busy === 'Waiting for GitHub'
  const choices = visibleRepos(session.repos, query)

  return (
    <>
      <SectionHeader>GitHub</SectionHeader>
      <Card variant="outlined" className="mx-4 p-4">
        {session.profile ? (
          <>
            <p className="md-title-small text-on-surface">{session.profile.name || session.profile.login}</p>
            <p className="md-body-small text-on-surface-variant">@{session.profile.login}</p>
            <p className="md-body-medium mt-2 text-on-surface">
              {session.missingRepo
                ? `Couldn't find ${session.missingRepo}.`
                : session.repo
                  ? `Writing to ${session.repo}`
                  : 'Choose a repository.'}
            </p>
            {session.busy && <p className="md-body-small mt-1 text-on-surface-variant">{session.busy}</p>}
            {session.error && <p className="md-body-medium mt-1 text-error">{session.error}</p>}
            {session.catalogOpen && !session.resolving && (
              <>
                <div className="mt-3">
                  <TextField
                    label="Find a repository"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    helper="Repositories this sign-in can access. Tap one to use it."
                  />
                </div>
                <div className="mt-3 flex max-h-80 flex-col gap-1 overflow-y-auto">
                  {choices.map((item) => {
                    const selected = item.fullName === session.repo
                    return (
                      <ListItem
                        key={item.fullName}
                        headline={item.fullName}
                        supporting={item.defaultBranch}
                        trailing={selected ? <Icon name="check" size={20} className="text-primary" /> : undefined}
                        onClick={() => void session.selectRepo(item.fullName)}
                      />
                    )
                  })}
                  {choices.length === 0 && !session.busy && (
                    <p className="md-body-medium text-on-surface-variant">
                      {session.repos.length === 0
                        ? 'GitHub returned no repositories for this account.'
                        : 'No repository matches that name.'}
                    </p>
                  )}
                </div>
              </>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {session.catalogOpen && !session.resolving && (
                <Button variant="tonal" onClick={() => void session.forkRepo()}>
                  Fork Morphe-AutoBuilds
                </Button>
              )}
              {!session.catalogOpen && !session.resolving && (
                <Button variant="tonal" onClick={() => void session.browseRepos()}>
                  Choose a repository
                </Button>
              )}
              <Button variant="outlined" onClick={() => void session.signOut()}>
                Sign out
              </Button>
            </div>
            {session.catalogOpen && !session.resolving && (
              <p className="md-body-small mt-3 text-on-surface-variant">Forks {UPSTREAM_REPO}, the original pipeline.</p>
            )}
          </>
        ) : (
          <>
            <p className="md-body-medium text-on-surface-variant">
              Sign in to commit the build configuration and start GitHub Actions.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              <Button
                icon="open-in-new"
                loading={githubBusy}
                onClick={() => {
                  const clientId = githubClientId(session.clientId)
                  setFailure(null)
                  void session.beginDeviceFlow(clientId).then(
                    (start) => {
                      setDevice(start)
                      const controller = new AbortController()
                      void session.finishDeviceFlow(clientId, start, controller.signal).then(
                        () => {
                          setDevice(null)
                          show({ message: 'Signed in.' })
                        },
                        (error: unknown) => {
                          const message = error instanceof Error ? error.message : 'GitHub sign-in failed.'
                          if (message !== 'Sign-in cancelled') setFailure(message)
                        },
                      )
                    },
                    (error: unknown) => {
                      const message = error instanceof Error ? error.message : 'Could not start GitHub sign-in.'
                      setFailure(message)
                      show({ message })
                    },
                  )
                }}
              >
                Sign in with GitHub
              </Button>
              {failure && <p className="md-body-medium text-error">{failure}</p>}
              {device && <DeviceSignIn code={device.userCode} url={device.verificationUri} />}
              <TextField label="Personal access token" value={token} onChange={(event) => setToken(event.target.value)} type="password" helper="Needs repo, workflow, and read:user." />
              <Button
                variant="outlined"
                disabled={!token.trim() || Boolean(session.busy)}
                onClick={() =>
                  void session.signInWithToken(token).then(
                    () => {
                      setToken('')
                      show({ message: 'Signed in.' })
                    },
                    () => undefined,
                  )
                }
              >
                Use token
              </Button>
            </div>
          </>
        )}
      </Card>

      <GitlabSection />

      <OauthClientIds />
    </>
  )
}

const CLIENT_IDS_KEY = 'morphe.oauth.showClientIds'

function OauthClientIds() {
  const session = useSession()
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(CLIENT_IDS_KEY) === '1'
    } catch {
      return false
    }
  })

  const setOpenPersisted = (checked: boolean) => {
    setOpen(checked)
    try {
      localStorage.setItem(CLIENT_IDS_KEY, checked ? '1' : '0')
    } catch {
      // The choice still applies until the app is closed.
    }
  }

  return (
    <>
      <SectionHeader>OAuth client ids</SectionHeader>
      <Card variant="outlined" className="mx-4 p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={open}
            onChange={(event) => setOpenPersisted(event.target.checked)}
            className="mt-1 h-5 w-5"
            style={{ accentColor: 'var(--md-sys-color-primary)' }}
          />
          <span>
            <span className="md-body-large block text-on-surface">Use your own OAuth apps</span>
            <span className="md-body-medium text-on-surface-variant">
              Leave this off to use the ids built into the app. Turn it on to replace the GitHub or GitLab id.
            </span>
          </span>
        </label>
        {open && (
          <div className="mt-4 flex flex-col gap-3">
            <TextField
              label="GitHub OAuth client id"
              value={session.clientId}
              onChange={(event) => session.setClientId(event.target.value)}
              helper="Used by Sign in with GitHub. Clear it to go back to the built-in id."
            />
            <TextField
              label="GitLab application id"
              value={session.gitlabClientId}
              onChange={(event) => session.setGitlabClientId(event.target.value)}
              helper="Used by Sign in with GitLab. Clear it to go back to the built-in id."
            />
          </div>
        )}
      </Card>
    </>
  )
}
