import { useState } from 'react'
import { parseGitlabProject } from '@/build/config'
import type { GitlabDeviceStart, GitlabProject } from '@/build/gitlab'
import { useSession } from '@/build/session'
import { Button, Card, ListItem, TextField, useSnackbar } from '@/ui/primitives'
import { SectionHeader } from '@/ui/layout'

export function GitlabSection() {
  const session = useSession()
  const { show } = useSnackbar()
  const [token, setToken] = useState('')
  const [name, setName] = useState('morphe-apps')
  const [projects, setProjects] = useState<GitlabProject[] | null>(null)
  const [device, setDevice] = useState<GitlabDeviceStart | null>(null)
  const current = session.snapshot ? parseGitlabProject(session.snapshot.workflowYml) : null
  const signedIn = session.gitlabSignedIn

  const loadProjects = async () => {
    try {
      setProjects(await session.listGitlabProjects())
    } catch (error) {
      show({ message: error instanceof Error ? error.message : 'Could not list GitLab projects.' })
    }
  }

  const useProject = async (project: { id: string; path: string }) => {
    try {
      show({ message: await session.configureGitlabRelease(project) })
    } catch (error) {
      show({ message: error instanceof Error ? error.message : 'Could not save the release project.' })
    }
  }

  const create = async () => {
    try {
      show({ message: await session.createGitlabReleaseProject(name) })
      setProjects(null)
    } catch (error) {
      show({ message: error instanceof Error ? error.message : 'Could not create the GitLab project.' })
    }
  }

  const startSignIn = () => {
    const clientId = session.gitlabClientId.trim()
    void session.beginGitlabDeviceFlow(clientId).then(
      (start) => {
        setDevice(start)
        const controller = new AbortController()
        void session.finishGitlabDeviceFlow(clientId, start, controller.signal).then(
          () => {
            setDevice(null)
            show({ message: 'Signed in to GitLab.' })
          },
          () => setDevice(null),
        )
      },
      (error: unknown) => show({ message: error instanceof Error ? error.message : 'Could not start GitLab sign-in.' }),
    )
  }

  return (
    <>
      <SectionHeader>GitLab releases</SectionHeader>
      <Card variant="outlined" className="mx-4 p-4">
        <p className="md-body-medium text-on-surface-variant">
          Optional. The rest of the app works without GitLab. Sign in here only when you want releases on a project you own.
        </p>
        <p className="md-body-medium mt-2 text-on-surface-variant">
          {current
            ? `Workflows publish to GitLab project ${current.id}${current.path ? ` (${current.path})` : ''}.`
            : 'The workflows do not name a GitLab project yet.'}{' '}
          A new fork should publish to a project you own.
        </p>
        <div className="mt-3 flex flex-col gap-3">
          {signedIn ? (
            <>
              <p className="md-body-medium text-on-surface">
                {session.gitlabUser ? `Signed in as ${session.gitlabUser.username}.` : 'GitLab token saved.'}
              </p>
              <Button variant="outlined" disabled={Boolean(session.busy)} onClick={() => void session.signOutGitlab()}>
                Sign out of GitLab
              </Button>
            </>
          ) : (
            <>
              <TextField
                label="GitLab application id"
                value={session.gitlabClientId}
                onChange={(event) => session.setGitlabClientId(event.target.value)}
                helper="Optional. Create an OAuth app on gitlab.com and turn on device grant. No client secret."
              />
              <Button icon="open-in-new" disabled={!session.gitlabClientId.trim() || Boolean(session.busy)} onClick={startSignIn}>
                Sign in with GitLab
              </Button>
              {device && (
                <p className="md-body-medium text-on-surface">
                  Enter <strong>{device.userCode}</strong> at {device.verificationUri}
                </p>
              )}
              <TextField
                label="Personal access token"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                type="password"
                helper="Optional alternative. Needs the api scope, and does not expire on its own."
              />
              <Button
                variant="outlined"
                disabled={!token.trim() || Boolean(session.busy)}
                onClick={() =>
                  void session.setGitlabToken(token).then(
                    () => {
                      setToken('')
                      show({ message: 'GitLab token saved.' })
                    },
                    (error: unknown) => show({ message: error instanceof Error ? error.message : 'GitLab rejected that token.' }),
                  )
                }
              >
                Use token
              </Button>
            </>
          )}
          <p className="md-body-small text-on-surface-variant">
            Creating a project imports this GitHub repository and writes the project id into the workflow files.
            {session.gitlabUser
              ? ' Sign-in tokens expire, so GitHub Actions gets a project access token instead.'
              : ' A saved personal access token is stored as the GITLAB_TOKEN Actions secret.'}{' '}
            {session.snapshot?.isPrivate ? 'A private repository is imported with your GitHub token.' : ''}
          </p>
          <TextField label="New project name" value={name} onChange={(event) => setName(event.target.value)} helper="Public project on gitlab.com." />
          <Button icon="add" disabled={!session.repo || !signedIn || Boolean(session.busy)} onClick={() => void create()}>
            Create release project
          </Button>
          <Button variant="outlined" disabled={!signedIn || Boolean(session.busy)} onClick={() => void loadProjects()}>
            Use an existing project
          </Button>
          {projects && projects.length === 0 && <p className="md-body-small text-on-surface-variant">No projects belong to this account.</p>}
          {projects && projects.length > 0 && (
            <div className="flex flex-col gap-1">
              {projects.map((project) => (
                <ListItem
                  key={project.id}
                  headline={project.pathWithNamespace}
                  supporting={String(project.id)}
                  onClick={() => void useProject({ id: String(project.id), path: project.pathWithNamespace })}
                />
              ))}
            </div>
          )}
        </div>
      </Card>
    </>
  )
}
