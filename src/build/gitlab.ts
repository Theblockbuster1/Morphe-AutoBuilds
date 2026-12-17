import { requestJson } from './http'

export interface GitlabAsset {
  name: string
  url: string
}

export interface GitlabRelease {
  name: string
  tag: string
  releasedAt: string | null
  assets: GitlabAsset[]
}

export interface GitlabListing {
  pageUrl: string
  releases: GitlabRelease[]
}

export async function loadGitlabReleases(id: string, fallbackPath: string | null, token: string | null): Promise<GitlabListing> {
  const headers: Record<string, string> = {}
  if (token) headers['PRIVATE-TOKEN'] = token
  const project = await requestJson<{ web_url?: string }>(`https://gitlab.com/api/v4/projects/${encodeURIComponent(id)}`, { headers })
  const pageUrl = project.web_url ? `${project.web_url}/-/releases` : releasePage(id, fallbackPath)
  const releases = await requestJson<
    { name?: string; tag_name?: string; released_at?: string; assets?: { links?: { name?: string; url?: string; direct_asset_url?: string }[] } }[]
  >(`https://gitlab.com/api/v4/projects/${encodeURIComponent(id)}/releases?per_page=5`, { headers })
  return {
    pageUrl,
    releases: releases.map((release) => ({
      name: release.name || release.tag_name || 'Release',
      tag: release.tag_name || '',
      releasedAt: release.released_at ?? null,
      assets: (release.assets?.links ?? [])
        .filter((link) => link.url || link.direct_asset_url)
        .map((link) => ({
          name: link.name || 'Asset',
          url: link.direct_asset_url || link.url || '',
        })),
    })),
  }
}

export interface GitlabProject {
  id: number
  pathWithNamespace: string
  webUrl: string
  importStatus: string | null
  importError: string | null
  importing: boolean
}

export async function listOwnedProjects(token: string): Promise<GitlabProject[]> {
  const projects = await requestJson<GitlabProjectResponse[]>(
    'https://gitlab.com/api/v4/projects?owned=true&simple=true&per_page=50&order_by=updated_at',
    { headers: gitlabHeaders(token) },
  )
  return projects.map(toProject)
}

export async function createReleaseProject(
  gitlabToken: string,
  name: string,
  source: { fullName: string; isPrivate: boolean; githubToken: string },
): Promise<GitlabProject> {
  const path = slug(name)
  const imported = source.isPrivate
    ? `https://x-access-token:${encodeURIComponent(source.githubToken)}@github.com/${source.fullName}.git`
    : `https://github.com/${source.fullName}.git`
  let created: GitlabProjectResponse
  try {
    created = await requestJson<GitlabProjectResponse>('https://gitlab.com/api/v4/projects', {
      method: 'POST',
      headers: { ...gitlabHeaders(gitlabToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: path,
        path,
        visibility: 'public',
        description: 'Morphe AutoBuilds release mirror',
        import_url: imported,
      }),
    })
  } catch (error) {
    throw new Error(scrub(error instanceof Error ? error.message : 'Could not create the GitLab project', source.githubToken))
  }
  const project = await waitForImport(gitlabToken, created.id, source.githubToken)
  return project
}

async function waitForImport(token: string, id: number, githubToken: string): Promise<GitlabProject> {
  let idle = 0
  let last: GitlabProject | null = null
  for (let attempt = 0; attempt < 20; attempt += 1) {
    last = toProject(
      await requestJson<GitlabProjectResponse>(`https://gitlab.com/api/v4/projects/${id}`, { headers: gitlabHeaders(token) }),
    )
    if (last.importStatus === 'failed') {
      throw new Error(scrub(last.importError || 'GitLab could not import the repository', githubToken))
    }
    if (last.importStatus === 'finished') return { ...last, importing: false }
    if (last.importStatus == null || last.importStatus === 'none') {
      idle += 1
      if (idle >= 2) return { ...last, importing: false }
    } else {
      idle = 0
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  return { ...(last as GitlabProject), importing: true }
}

function toProject(project: GitlabProjectResponse): GitlabProject {
  const status = project.import_status ?? null
  return {
    id: project.id,
    pathWithNamespace: project.path_with_namespace,
    webUrl: project.web_url ?? `https://gitlab.com/${project.path_with_namespace}`,
    importStatus: status,
    importError: project.import_error ?? null,
    importing: status === 'scheduled' || status === 'started',
  }
}

function slug(name: string): string {
  const path = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (!path) throw new Error('Enter a project name.')
  return path
}

function gitlabHeaders(token: string): Record<string, string> {
  return { 'PRIVATE-TOKEN': token }
}

function scrub(text: string, secret: string): string {
  if (!secret) return text
  return text.split(secret).join('***').split(encodeURIComponent(secret)).join('***')
}

interface GitlabProjectResponse {
  id: number
  path_with_namespace: string
  web_url?: string
  import_status?: string | null
  import_error?: string | null
}

export function releasePage(id: string, path: string | null): string {
  if (path && path.includes('/')) return `https://gitlab.com/${path}/-/releases`
  return `https://gitlab.com/projects/${id}/-/releases`
}
