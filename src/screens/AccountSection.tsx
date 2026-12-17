import { useEffect, useState } from 'react'
import type { DeviceStart } from '@/build/github'
import { useSession } from '@/build/session'
import { Button, Card, ListItem, TextField } from '@/ui/primitives'
import { SectionHeader } from '@/ui/layout'
import { useSnackbar } from '@/ui/primitives'

export function AccountSection() {
  const session = useSession()
  const { show } = useSnackbar()
  const [token, setToken] = useState('')
  const [device, setDevice] = useState<DeviceStart | null>(null)
  const [gitlab, setGitlab] = useState('')

  useEffect(() => {
    let cancelled = false
    void session.gitlabToken().then((value) => {
      if (!cancelled && value) setGitlab(value)
    })
    return () => {
      cancelled = true
    }
  }, [session])

  return (
    <>
      <SectionHeader>GitHub</SectionHeader>
      <Card variant="outlined" className="mx-4 p-4">
        {session.profile ? (
          <>
            <p className="md-title-small text-on-surface">{session.profile.name || session.profile.login}</p>
            <p className="md-body-small text-on-surface-variant">@{session.profile.login}</p>
            <p className="md-body-medium mt-2 text-on-surface">
              {session.repo ? `Writing to ${session.repo}` : 'Choose a repository.'}
              {session.demo ? ' Preview mode is on until a repository is selected.' : ''}
            </p>
            <div className="mt-3 flex flex-col gap-1">
              {session.repos
                .filter((item) => item.fullName.toLowerCase().includes('morphe'))
                .map((item) => (
                  <ListItem
                    key={item.fullName}
                    headline={item.fullName}
                    supporting={item.defaultBranch}
                    onClick={() => void session.selectRepo(item.fullName)}
                  />
                ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="tonal" onClick={() => void session.forkRepo()}>
                Fork Morphe-AutoBuilds
              </Button>
              <Button variant="outlined" onClick={() => void session.signOut()}>
                Sign out
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="md-body-medium text-on-surface-variant">
              Sign in to commit the build configuration and start GitHub Actions. Until then the Builds tab uses a local preview.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              <TextField label="OAuth client id" value={session.clientId} onChange={(event) => session.setClientId(event.target.value)} helper="Public device-flow client. No secret is stored." />
              <Button
                icon="open-in-new"
                disabled={!session.clientId.trim() || Boolean(session.busy)}
                onClick={() => {
                  void session.beginDeviceFlow(session.clientId).then(
                    (start) => {
                      setDevice(start)
                      const controller = new AbortController()
                      void session.finishDeviceFlow(session.clientId, start, controller.signal).then(
                        () => {
                          setDevice(null)
                          show({ message: 'Signed in.' })
                        },
                        () => undefined,
                      )
                    },
                    (error: unknown) => show({ message: error instanceof Error ? error.message : 'Could not start device sign-in.' }),
                  )
                }}
              >
                Sign in with GitHub
              </Button>
              {device && (
                <p className="md-body-medium text-on-surface">
                  Enter <strong>{device.userCode}</strong> at {device.verificationUri}
                </p>
              )}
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

      <SectionHeader>GitLab</SectionHeader>
      <Card variant="outlined" className="mx-4 p-4">
        <TextField label="GitLab token" value={gitlab} onChange={(event) => setGitlab(event.target.value)} type="password" helper="Only needed when the release project is private." />
        <Button
          className="mt-3"
          variant="tonal"
          onClick={() =>
            void session.setGitlabToken(gitlab).then(() => show({ message: gitlab.trim() ? 'GitLab token saved.' : 'GitLab token removed.' }))
          }
        >
          Save GitLab token
        </Button>
      </Card>
    </>
  )
}
