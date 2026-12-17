import { deviceSignInUrl } from './device'
import { request, requestJson } from './http'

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
  if (token) Object.assign(headers, gitlabAuthHeaders(token))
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
    { headers: gitlabAuthHeaders(token) },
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
      headers: { ...gitlabAuthHeaders(gitlabToken), 'Content-Type': 'application/json' },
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
      await requestJson<GitlabProjectResponse>(`https://gitlab.com/api/v4/projects/${id}`, { headers: gitlabAuthHeaders(token) }),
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

export function gitlabAuthHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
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

export interface GitlabUser {
  username: string
  name: string
}

export interface GitlabDeviceStart {
  deviceCode: string
  userCode: string
  verificationUri: string
  interval: number
}

/** Device-flow sign-in expires. A personal access token does not. */
export interface GitlabGrant {
  kind: 'oauth' | 'pat'
  accessToken: string
  refreshToken: string | null
  accessExpiresAt: number | null
  refreshExpiresAt: number | null
  clientId: string | null
}

interface OauthTokenBody {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  refresh_token_expires_in?: number
  error?: string
  error_description?: string
}

export const GITLAB_REFRESH_SKEW_MS = 5 * 60 * 1000
const GITLAB_SCOPE = 'api'

/** Public device-flow application for this app. The client secret is not used and is not stored. */
export const BUILTIN_GITLAB_CLIENT_ID = '24e4f5eaf86caf1ce46c0ec12fb5a5c57a31fe467af41173056e1e544054885d'

export function gitlabClientId(override: string | null | undefined): string {
  const trimmed = override?.trim()
  return trimmed || BUILTIN_GITLAB_CLIENT_ID
}

export class GitlabReauthError extends Error {
  constructor(message = 'GitLab sign-in expired. Sign in again.') {
    super(message)
    this.name = 'GitlabReauthError'
  }
}

export async function fetchGitlabUser(token: string): Promise<GitlabUser> {
  const user = await requestJson<{ username: string; name?: string | null }>('https://gitlab.com/api/v4/user', {
    headers: gitlabAuthHeaders(token),
  })
  return { username: user.username, name: user.name || user.username }
}

export async function startGitlabDeviceFlow(clientId: string): Promise<GitlabDeviceStart> {
  const body = await requestJson<{
    device_code: string
    user_code: string
    verification_uri: string
    verification_uri_complete?: string
    interval?: number
  }>('https://gitlab.com/oauth/authorize_device', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({ client_id: clientId.trim(), scope: GITLAB_SCOPE }),
  })
  return {
    deviceCode: body.device_code,
    userCode: body.user_code,
    verificationUri: deviceSignInUrl(body.verification_uri, body.user_code, body.verification_uri_complete),
    interval: body.interval ?? 5,
  }
}

export async function pollGitlabDeviceFlow(clientId: string, start: GitlabDeviceStart, signal: AbortSignal): Promise<GitlabGrant> {
  let interval = start.interval
  while (!signal.aborted) {
    await sleep(interval * 1000, signal)
    const response = await request('https://gitlab.com/oauth/token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody({
        client_id: clientId.trim(),
        device_code: start.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    })
    const body = parseOauthBody(response.text)
    if (body.access_token) return grantFromOauthBody(body, Date.now(), clientId.trim())
    if (body.error === 'authorization_pending') continue
    if (body.error === 'slow_down') {
      interval += 5
      continue
    }
    throw new Error(body.error_description || body.error || 'GitLab did not authorize this device')
  }
  throw new Error('Sign-in cancelled')
}

export async function refreshGitlabGrant(clientId: string, refreshToken: string, now = Date.now()): Promise<GitlabGrant> {
  const response = await request('https://gitlab.com/oauth/token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody(refreshRequestBody(clientId, refreshToken)),
  })
  const body = parseOauthBody(response.text)
  if (body.error === 'invalid_grant') throw new GitlabReauthError()
  if (body.error || !body.access_token) {
    throw new Error(body.error_description || body.error || 'GitLab did not refresh the sign-in')
  }
  return grantFromOauthBody(body, now, clientId)
}

export function grantFromAccessToken(accessToken: string): GitlabGrant {
  return { kind: 'pat', accessToken, refreshToken: null, accessExpiresAt: null, refreshExpiresAt: null, clientId: null }
}

export function grantFromOauthBody(body: OauthTokenBody, now: number, clientId: string | null): GitlabGrant {
  if (!body.access_token) throw new Error(body.error_description || body.error || 'GitLab did not return an access token')
  return {
    kind: 'oauth',
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? null,
    accessExpiresAt: expiryAt(now, body.expires_in),
    refreshExpiresAt: body.refresh_token ? expiryAt(now, body.refresh_token_expires_in) : null,
    clientId,
  }
}

export function grantNeedsRefresh(grant: GitlabGrant, now: number): boolean {
  if (grant.kind !== 'oauth' || !grant.refreshToken || grant.accessExpiresAt == null) return false
  return now + GITLAB_REFRESH_SKEW_MS >= grant.accessExpiresAt
}

export function serializeGrant(grant: GitlabGrant): string {
  return JSON.stringify({
    v: 1,
    kind: grant.kind,
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    accessExpiresAt: grant.accessExpiresAt,
    refreshExpiresAt: grant.refreshExpiresAt,
    clientId: grant.clientId,
  })
}

/** A raw token from an older build is a personal access token. */
export function parseStoredGrant(raw: string): GitlabGrant {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{')) return grantFromAccessToken(trimmed)
  const body = JSON.parse(trimmed) as Partial<GitlabGrant>
  if (typeof body.accessToken !== 'string' || !body.accessToken) throw new Error('Stored GitLab sign-in is unreadable')
  const kind = body.kind === 'oauth' ? 'oauth' : 'pat'
  return {
    kind,
    accessToken: body.accessToken,
    refreshToken: typeof body.refreshToken === 'string' && body.refreshToken ? body.refreshToken : null,
    accessExpiresAt: typeof body.accessExpiresAt === 'number' ? body.accessExpiresAt : null,
    refreshExpiresAt: typeof body.refreshExpiresAt === 'number' ? body.refreshExpiresAt : null,
    clientId: typeof body.clientId === 'string' && body.clientId ? body.clientId : null,
  }
}

export function refreshRequestBody(clientId: string, refreshToken: string): Record<string, string> {
  return { client_id: clientId, grant_type: 'refresh_token', refresh_token: refreshToken }
}

export function projectTokenExpiry(now: Date): string {
  const day = new Date(now.getTime() + 364 * 24 * 60 * 60 * 1000)
  return day.toISOString().slice(0, 10)
}

/** A project access token stays valid for Actions. The OAuth token would expire in a couple of hours. */
export async function createProjectAccessToken(token: string, projectId: string, now = new Date()): Promise<string> {
  try {
    return await postProjectToken(token, projectId, 'morphe-autobuilds', now)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (!/taken|already/i.test(message)) throw error
    return postProjectToken(token, projectId, `morphe-autobuilds-${now.getTime()}`, now)
  }
}

async function postProjectToken(token: string, projectId: string, name: string, now: Date): Promise<string> {
  const created = await requestJson<{ token?: string }>(`https://gitlab.com/api/v4/projects/${encodeURIComponent(projectId)}/access_tokens`, {
    method: 'POST',
    headers: { ...gitlabAuthHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, scopes: ['api'], expires_at: projectTokenExpiry(now) }),
  })
  if (!created.token) throw new Error('GitLab did not return a project access token')
  return created.token
}

function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString()
}

function expiryAt(now: number, seconds: number | undefined): number | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null
  return now + seconds * 1000
}

function parseOauthBody(text: string): OauthTokenBody {
  try {
    return JSON.parse(text) as OauthTokenBody
  } catch {
    throw new Error('GitLab returned an unreadable token response')
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Sign-in cancelled'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Sign-in cancelled'))
    }
    signal.addEventListener('abort', onAbort)
  })
}

export function releasePage(id: string, path: string | null): string {
  if (path && path.includes('/')) return `https://gitlab.com/${path}/-/releases`
  return `https://gitlab.com/projects/${id}/-/releases`
}
