import { useState } from 'react'
import { githubClientId, type DeviceStart } from '@/build/github'
import { UPSTREAM_REPO } from '@/build/model'
import { useSession } from '@/build/session'
import { GitlabSection } from '@/screens/GitlabSection'
import { Button, Card, ListItem, TextField } from '@/ui/primitives'
import { SectionHeader } from '@/ui/layout'
import { useSnackbar } from '@/ui/primitives'

export function AccountSection() {
  const session = useSession()
  const { show } = useSnackbar()
  const [token, setToken] = useState('')
  const [device, setDevice] = useState<DeviceStart | null>(null)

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
            <p className="md-body-small mt-3 text-on-surface-variant">Forks {UPSTREAM_REPO}, the original pipeline.</p>
          </>
        ) : (
          <>
            <p className="md-body-medium text-on-surface-variant">
              Sign in to commit the build configuration and start GitHub Actions.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              <TextField label="OAuth client id" value={session.clientId} onChange={(event) => session.setClientId(event.target.value)} helper="Built in for this app. Replace it only to use your own OAuth app." />
              <Button
                icon="open-in-new"
                disabled={Boolean(session.busy)}
                onClick={() => {
                  const clientId = githubClientId(session.clientId)
                  void session.beginDeviceFlow(clientId).then(
                    (start) => {
                      setDevice(start)
                      const controller = new AbortController()
                      void session.finishDeviceFlow(clientId, start, controller.signal).then(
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

      <GitlabSection />
    </>
  )
}
