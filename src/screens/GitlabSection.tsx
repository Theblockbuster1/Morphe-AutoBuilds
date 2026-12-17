import { useEffect, useState } from 'react'
import { parseGitlabProject } from '@/build/config'
import type { GitlabProject } from '@/build/gitlab'
import { useSession } from '@/build/session'
import { Button, Card, ListItem, TextField } from '@/ui/primitives'
import { SectionHeader } from '@/ui/layout'
import { useSnackbar } from '@/ui/primitives'

export function GitlabSection() {
  const session = useSession()
  const { show } = useSnackbar()
  const [token, setToken] = useState('')
  const [name, setName] = useState('morphe-apps')
  const [projects, setProjects] = useState<GitlabProject[] | null>(null)
  const current = session.snapshot ? parseGitlabProject(session.snapshot.workflowYml) : null

  useEffect(() => {
    let cancelled = false
    void session.gitlabToken().then((value) => {
      if (!cancelled && value) setToken(value)
    })
    return () => {
      cancelled = true
    }
  }, [session])

  const rememberToken = async () => {
    await session.setGitlabToken(token)
  }

  const loadProjects = async () => {
    try {
      await rememberToken()
      setProjects(await session.listGitlabProjects())
    } catch (error) {
      show({ message: error instanceof Error ? error.message : 'Could not list GitLab projects.' })
    }
  }

  const useProject = async (project: { id: string; path: string }) => {
    try {
      await rememberToken()
      show({ message: await session.configureGitlabRelease(project) })
    } catch (error) {
      show({ message: error instanceof Error ? error.message : 'Could not save the release project.' })
    }
  }

  const create = async () => {
    try {
      await rememberToken()
      show({ message: await session.createGitlabReleaseProject(name) })
      setProjects(null)
    } catch (error) {
      show({ message: error instanceof Error ? error.message : 'Could not create the GitLab project.' })
    }
  }

  return (
    <>
      <SectionHeader>GitLab releases</SectionHeader>
      <Card variant="outlined" className="mx-4 p-4">
        <p className="md-body-medium text-on-surface-variant">
          {current
            ? `Workflows publish to GitLab project ${current.id}${current.path ? ` (${current.path})` : ''}.`
            : 'The workflows do not name a GitLab project yet.'}{' '}
          A new fork should publish to a project you own. The original pipeline publishes to someone else’s project.
        </p>
        <div className="mt-3 flex flex-col gap-3">
          <TextField
            label="GitLab token"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            type="password"
            helper="Personal access token with the api scope."
          />
          <Button
            variant="tonal"
            disabled={Boolean(session.busy)}
            onClick={() =>
              void session.setGitlabToken(token).then(() => show({ message: token.trim() ? 'GitLab token saved.' : 'GitLab token removed.' }))
            }
          >
            Save GitLab token
          </Button>
          <p className="md-body-small text-on-surface-variant">
            Creating a project imports this GitHub repository, writes the project id into the workflow files, and stores this token as the GITLAB_TOKEN Actions secret.
            {session.snapshot?.isPrivate ? ' A private repository is imported with your GitHub token.' : ''}
          </p>
          <TextField label="New project name" value={name} onChange={(event) => setName(event.target.value)} helper="Public project on gitlab.com." />
          <Button icon="add" disabled={!session.repo || !token.trim() || Boolean(session.busy)} onClick={() => void create()}>
            Create release project
          </Button>
          <Button variant="outlined" disabled={!token.trim() || Boolean(session.busy)} onClick={() => void loadProjects()}>
            Use an existing project
          </Button>
          {projects && projects.length === 0 && <p className="md-body-small text-on-surface-variant">No projects belong to this token.</p>}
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
