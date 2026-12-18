import { parseArchConfig, parsePatchConfig, RELEASE_WORKFLOWS } from './config'
import { deviceSignInUrl } from './device'
import { sealSecret } from './seal'
import { request, requestJson, requestOk } from './http'
import { UPSTREAM_REPO } from './model'
import type { AppFileRef, FileChange, RemoteSnapshot, RunInfo, WorkflowInfo } from './model'

export interface RepoChoice {
  fullName: string
  isPrivate: boolean
  defaultBranch: string
  description: string | null
}

export interface Profile {
  login: string
  name: string | null
  avatarUrl: string
}

export interface DeviceStart {
  deviceCode: string
  userCode: string
  verificationUri: string
  interval: number
}

/** Device-flow sign-in. A personal access token has no refresh token and no expiry. */
export interface GithubGrant {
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

/** Refresh this long before GitHub expires the access token. */
export const ACCESS_REFRESH_SKEW_MS = 5 * 60 * 1000

export class GithubReauthError extends Error {
  constructor(message = 'GitHub sign-in expired. Sign in again.') {
    super(message)
    this.name = 'GithubReauthError'
  }
}

const SCOPE = 'repo workflow read:user offline_access'

/** Public device-flow client for this app. The client secret is not used and is not stored. */
export const BUILTIN_GITHUB_CLIENT_ID = 'Ov23li5cA3n1RCaqY0VF'

export function githubClientId(override: string | null | undefined): string {
  const trimmed = override?.trim()
  return trimmed || BUILTIN_GITHUB_CLIENT_ID
}

export async function fetchProfile(token: string): Promise<Profile> {
  const user = await requestJson<{ login: string; name?: string | null; avatar_url?: string }>('https://api.github.com/user', {
    headers: ghHeaders(token),
  })
  return { login: user.login, name: user.name ?? null, avatarUrl: user.avatar_url ?? '' }
}

const FORM_HEADERS = {
  Accept: 'application/json',
  'Content-Type': 'application/x-www-form-urlencoded',
  'User-Agent': 'Morphe-AutoBuilds',
}

function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString()
}

export async function startDeviceFlow(clientId: string): Promise<DeviceStart> {
  let body: {
    device_code?: string
    user_code?: string
    verification_uri?: string
    verification_uri_complete?: string
    interval?: number
    error?: string
    error_description?: string
  }
  try {
    body = await requestJson('https://github.com/login/device/code', {
      method: 'POST',
      headers: FORM_HEADERS,
      body: formBody({ client_id: clientId, scope: SCOPE }),
    })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : ''
    if (message.includes('Not Found')) {
      throw new Error('GitHub did not start sign-in. Check the OAuth client id, and that the app allows device flow.')
    }
    throw cause
  }
  if (!body.device_code || !body.user_code || !body.verification_uri) {
    throw new Error(body.error_description || body.error || 'GitHub did not start sign-in')
  }
  return {
    deviceCode: body.device_code,
    userCode: body.user_code,
    verificationUri: deviceSignInUrl(body.verification_uri, body.user_code, body.verification_uri_complete),
    interval: body.interval ?? 5,
  }
}

export async function pollDeviceFlow(clientId: string, start: DeviceStart, signal: AbortSignal): Promise<GithubGrant> {
  let interval = start.interval
  while (!signal.aborted) {
    await sleep(interval * 1000, signal)
    const response = await request('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: FORM_HEADERS,
      body: formBody({
        client_id: clientId,
        device_code: start.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    })
    const body = parseOauthBody(response.text)
    if (body.access_token) return grantFromOauthBody(body, Date.now(), clientId)
    if (body.error === 'authorization_pending') continue
    if (body.error === 'slow_down') {
      interval += 5
      continue
    }
    throw new Error(body.error_description || body.error || 'GitHub did not authorize this device')
  }
  throw new Error('Sign-in cancelled')
}

/** Exchange a device-flow refresh token. GitHub does not require the client secret for that flow. */
export async function refreshGithubGrant(clientId: string, refreshToken: string, now = Date.now()): Promise<GithubGrant> {
  const response = await request('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: FORM_HEADERS,
    body: formBody(refreshRequestBody(clientId, refreshToken)),
  })
  const body = parseOauthBody(response.text)
  if (body.error === 'bad_refresh_token') throw new GithubReauthError()
  if (body.error || !body.access_token) {
    throw new Error(body.error_description || body.error || 'GitHub did not refresh the sign-in')
  }
  return grantFromOauthBody(body, now, clientId)
}

export function grantFromAccessToken(accessToken: string): GithubGrant {
  return {
    accessToken,
    refreshToken: null,
    accessExpiresAt: null,
    refreshExpiresAt: null,
    clientId: null,
  }
}

export function grantFromOauthBody(body: OauthTokenBody, now: number, clientId: string | null): GithubGrant {
  if (!body.access_token) {
    throw new Error(body.error_description || body.error || 'GitHub did not return an access token')
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? null,
    accessExpiresAt: expiryAt(now, body.expires_in),
    refreshExpiresAt: body.refresh_token ? expiryAt(now, body.refresh_token_expires_in) : null,
    clientId,
  }
}

export function grantNeedsRefresh(grant: GithubGrant, now: number): boolean {
  if (!grant.refreshToken || grant.accessExpiresAt == null) return false
  return now + ACCESS_REFRESH_SKEW_MS >= grant.accessExpiresAt
}

export function refreshTokenExpired(grant: GithubGrant, now: number): boolean {
  return grant.refreshExpiresAt != null && now >= grant.refreshExpiresAt
}

export function serializeGrant(grant: GithubGrant): string {
  return JSON.stringify({
    v: 1,
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    accessExpiresAt: grant.accessExpiresAt,
    refreshExpiresAt: grant.refreshExpiresAt,
    clientId: grant.clientId,
  })
}

/** A raw token from an older build is a non-expiring personal access token. */
export function parseStoredGrant(raw: string): GithubGrant {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{')) return grantFromAccessToken(trimmed)
  const body = JSON.parse(trimmed) as Partial<GithubGrant>
  if (typeof body.accessToken !== 'string' || !body.accessToken) {
    throw new Error('Stored GitHub sign-in is unreadable')
  }
  return {
    accessToken: body.accessToken,
    refreshToken: typeof body.refreshToken === 'string' && body.refreshToken ? body.refreshToken : null,
    accessExpiresAt: typeof body.accessExpiresAt === 'number' ? body.accessExpiresAt : null,
    refreshExpiresAt: typeof body.refreshExpiresAt === 'number' ? body.refreshExpiresAt : null,
    clientId: typeof body.clientId === 'string' && body.clientId ? body.clientId : null,
  }
}

/** Device-flow refresh sends the public client id only. */
export function refreshRequestBody(clientId: string, refreshToken: string): Record<string, string> {
  return {
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  }
}

type RepoPayload = {
  name: string
  full_name: string
  private: boolean
  default_branch: string
  description: string | null
  owner: { login: string }
}

function repoChoice(repo: RepoPayload): RepoChoice {
  return {
    fullName: repo.full_name,
    isPrivate: repo.private,
    defaultBranch: repo.default_branch,
    description: repo.description,
  }
}

const REPO_NAME = /^[\w.-]+\/[\w.-]+$/

export function isRepoFullName(value: string): boolean {
  return REPO_NAME.test(value)
}

/**
 * The account-wide list and Fork stay hidden once a chosen repository is open.
 * They show on their own when nothing is chosen, or the chosen repository
 * cannot be found, and whenever the user asks to pick a different one.
 */
export function repositoryCatalogOpen(input: {
  savedRepo: string | null
  savedRepoFound: boolean
  requested: boolean
}): boolean {
  if (input.requested) return true
  if (!input.savedRepo || !input.savedRepoFound) return true
  return false
}

export function isRepoNotFound(error: unknown): boolean {
  return error instanceof Error && /^404\b/.test(error.message)
}

/** One repository. 404 is a missing repository; other failures still throw. */
export async function lookupRepo(token: string, fullName: string): Promise<RepoChoice | null> {
  if (!isRepoFullName(fullName)) return null
  const response = await request(`https://api.github.com/repos/${fullName}`, { headers: ghHeaders(token) })
  if (response.status === 404) return null
  if (response.status !== 200) throw new Error(githubFailure(response.status, response.text))
  return repoChoice(JSON.parse(response.text) as RepoPayload)
}

/** Morphe repositories first. The API order otherwise stays, which is recently updated. */
export function visibleRepos(repos: RepoChoice[], query: string): RepoChoice[] {
  const needle = query.trim().toLowerCase()
  const matched = needle ? repos.filter((repo) => repo.fullName.toLowerCase().includes(needle)) : [...repos]
  return matched.sort((left, right) => {
    const rank = (repo: RepoChoice) => (repo.fullName.toLowerCase().includes('morphe') ? 0 : 1)
    return rank(left) - rank(right)
  })
}

export async function listRepos(token: string, login?: string): Promise<RepoChoice[]> {
  const repos: RepoChoice[] = []
  const seen = new Set<string>()
  const add = (repo: RepoPayload) => {
    if (!repo.full_name || seen.has(repo.full_name)) return
    seen.add(repo.full_name)
    repos.push(repoChoice(repo))
  }
  for (let page = 1; page <= 4; page += 1) {
    const batch = await requestJson<RepoPayload[]>(
      `https://api.github.com/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`,
      { headers: ghHeaders(token) },
    )
    if (!Array.isArray(batch)) break
    for (const repo of batch) add(repo)
    if (batch.length < 100) break
  }
  if (login) {
    const fullName = `${login}/Morphe-AutoBuilds`
    if (!seen.has(fullName)) {
      const response = await request(`https://api.github.com/repos/${fullName}`, { headers: ghHeaders(token) })
      if (response.status === 200) add(JSON.parse(response.text) as RepoPayload)
    }
  }
  return repos
}

export async function forkUpstream(token: string, login: string): Promise<string> {
  await requestOk(`https://api.github.com/repos/${UPSTREAM_REPO}/forks`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: '{}',
  })
  const fullName = `${login}/Morphe-AutoBuilds`
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await request(`https://api.github.com/repos/${fullName}`, { headers: ghHeaders(token) })
    if (response.status === 200) return fullName
    await sleep(1500)
  }
  return fullName
}

export async function readRepo(
  token: string,
  fullName: string,
  onProgress: (done: number, total: number) => void,
): Promise<RemoteSnapshot> {
  const repo = await requestJson<{ default_branch: string; private: boolean }>(`https://api.github.com/repos/${fullName}`, {
    headers: ghHeaders(token),
  })
  const tree = await requestJson<{ truncated?: boolean; tree: { path: string; type: string }[] }>(
    `https://api.github.com/repos/${fullName}/git/trees/${repo.default_branch}?recursive=1`,
    { headers: ghHeaders(token) },
  )
  if (tree.truncated) throw new Error('This repository is too large to read in one pass.')
  const paths = tree.tree
    .filter((item) => item.type === 'blob' && wanted(item.path))
    .map((item) => item.path)
  let done = 0
  onProgress(0, paths.length)
  const texts = new Map<string, string>()
  await mapPool(paths, 8, async (path) => {
    try {
      texts.set(path, await readText(token, fullName, repo.default_branch, path, repo.private))
    } catch {
      // A single unreadable app file should not block the rest of the configuration.
    } finally {
      done += 1
      onProgress(done, paths.length)
    }
  })
  const [workflows, runs] = await Promise.all([
    readWorkflows(token, fullName).catch(() => []),
    readRuns(token, fullName).catch(() => []),
  ])
  return snapshotFromFiles(fullName, repo.default_branch, repo.private, texts, workflows, runs)
}

export async function commitFiles(token: string, fullName: string, branch: string, message: string, changes: FileChange[]): Promise<void> {
  const ref = await requestJson<{ object: { sha: string } }>(`https://api.github.com/repos/${fullName}/git/ref/heads/${branch}`, {
    headers: ghHeaders(token),
  })
  const current = await requestJson<{ tree: { sha: string } }>(`https://api.github.com/repos/${fullName}/git/commits/${ref.object.sha}`, {
    headers: ghHeaders(token),
  })
  const tree = []
  for (const change of changes) {
    if (change.content == null) {
      tree.push({ path: change.path, mode: '100644', type: 'blob', sha: null })
      continue
    }
    const blob = await requestJson<{ sha: string }>(`https://api.github.com/repos/${fullName}/git/blobs`, {
      method: 'POST',
      headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: change.content, encoding: 'utf-8' }),
    })
    tree.push({ path: change.path, mode: '100644', type: 'blob', sha: blob.sha })
  }
  const nextTree = await requestJson<{ sha: string }>(`https://api.github.com/repos/${fullName}/git/trees`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ base_tree: current.tree.sha, tree }),
  })
  const commit = await requestJson<{ sha: string }>(`https://api.github.com/repos/${fullName}/git/commits`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, tree: nextTree.sha, parents: [ref.object.sha] }),
  })
  await requestOk(`https://api.github.com/repos/${fullName}/git/refs/heads/${branch}`, {
    method: 'PATCH',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: commit.sha }),
  })
}

export async function dispatchWorkflow(token: string, fullName: string, workflow: string, ref: string, inputs: Record<string, string>): Promise<void> {
  await requestOk(`https://api.github.com/repos/${fullName}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref, inputs }),
  })
}

export async function setWorkflowEnabled(token: string, fullName: string, id: number, enabled: boolean): Promise<void> {
  await requestOk(`https://api.github.com/repos/${fullName}/actions/workflows/${id}/${enabled ? 'enable' : 'disable'}`, {
    method: 'PUT',
    headers: ghHeaders(token),
  })
}

export function customSourceUrls(input: string): { repo: string | null; name: string; urls: string[] } {
  const raw = input.trim()
  if (!raw) throw new Error('Enter a repository or a patches JSON link.')
  if (/^https?:\/\//i.test(raw)) {
    if (/\.json(\?.*)?$/i.test(raw)) {
      return { repo: null, name: decodeURIComponent(raw.split('/').pop() ?? raw), urls: [raw] }
    }
    const match = raw.match(/github\.com\/([\w.-]+)\/([\w.-]+)/i)
    if (!match) throw new Error('Use owner/repo or a link to a patches JSON file.')
    return repoUrls(`${match[1]}/${match[2].replace(/\.git$/, '')}`)
  }
  if (/^[\w.-]+\/[\w.-]+$/.test(raw)) return repoUrls(raw)
  throw new Error('Use owner/repo or a link to a patches JSON file.')
}

function repoUrls(repo: string): { repo: string; name: string; urls: string[] } {
  return {
    repo,
    name: repo,
    urls: [
      `https://raw.githubusercontent.com/${repo}/main/patches-list.json`,
      `https://raw.githubusercontent.com/${repo}/master/patches-list.json`,
    ],
  }
}

function snapshotFromFiles(
  fullName: string,
  branch: string,
  isPrivate: boolean,
  texts: Map<string, string>,
  workflows: WorkflowInfo[],
  runs: RunInfo[],
): RemoteSnapshot {
  const sources: Record<string, unknown> = {}
  const sourceText: Record<string, string> = {}
  const patchText: Record<string, string> = {}
  const appFiles: AppFileRef[] = []
  for (const [path, text] of texts) {
    if (path.startsWith('sources/') && path.endsWith('.json')) {
      const name = path.slice('sources/'.length, -'.json'.length)
      sourceText[path] = text
      try {
        sources[name] = JSON.parse(text)
      } catch {
        // Leave an unreadable source out of the picker.
      }
    } else if (path.startsWith('patches/') && path.endsWith('.txt')) {
      patchText[path] = text
    } else if (path.startsWith('apps/') && path.endsWith('.json')) {
      const ref = appRef(path, text)
      if (ref) appFiles.push(ref)
    }
  }
  return {
    fullName,
    branch,
    isPrivate,
    patchList: parseMaybe(texts.get('patch-config.json'), parsePatchConfig, []),
    archList: parseMaybe(texts.get('arch-config.json'), parseArchConfig, []),
    sources,
    sourceText,
    patchText,
    appFiles,
    workflowYml: texts.get('.github/workflows/patch.yml') ?? '',
    workflowFiles: Object.fromEntries(RELEASE_WORKFLOWS.map((path) => [path, texts.get(path) ?? '']).filter((entry) => entry[1] !== '')),
    workflows,
    runs,
  }
}

function appRef(path: string, text: string): AppFileRef | null {
  const match = path.match(/^apps\/([^/]+)\/([^/]+)\.json$/)
  if (!match) return null
  try {
    const json = JSON.parse(text) as { package?: string }
    if (!json.package) return null
    return { path, mirror: match[1], appName: match[2], packageName: json.package }
  } catch {
    return null
  }
}

export async function setActionsSecret(token: string, fullName: string, name: string, value: string): Promise<void> {
  const key = await requestJson<{ key_id: string; key: string }>(
    `https://api.github.com/repos/${fullName}/actions/secrets/public-key`,
    { headers: ghHeaders(token) },
  )
  await requestOk(`https://api.github.com/repos/${fullName}/actions/secrets/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ encrypted_value: sealSecret(value, key.key), key_id: key.key_id }),
  })
}

function wanted(path: string): boolean {
  if (path === 'patch-config.json' || path === 'arch-config.json' || RELEASE_WORKFLOWS.includes(path)) return true
  if (path.startsWith('sources/') && path.endsWith('.json')) return true
  if (path.startsWith('patches/') && path.endsWith('.txt')) return true
  return /^apps\/[^/]+\/[^/]+\.json$/.test(path)
}

async function readText(token: string, fullName: string, branch: string, path: string, isPrivate: boolean): Promise<string> {
  if (!isPrivate) {
    const raw = await request(`https://raw.githubusercontent.com/${fullName}/${branch}/${path}`)
    if (raw.status === 200) return raw.text
  }
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const response = await requestOk(`https://api.github.com/repos/${fullName}/contents/${encoded}?ref=${encodeURIComponent(branch)}`, {
    headers: { ...ghHeaders(token), Accept: 'application/vnd.github.raw' },
  })
  return response.text
}

async function readWorkflows(token: string, fullName: string): Promise<WorkflowInfo[]> {
  const body = await requestJson<{ workflows: { id: number; name: string; path: string; state: string }[] }>(
    `https://api.github.com/repos/${fullName}/actions/workflows?per_page=50`,
    { headers: ghHeaders(token) },
  )
  return body.workflows.map((workflow) => ({
    id: workflow.id,
    name: workflow.name,
    path: workflow.path,
    state: workflow.state,
  }))
}

async function readRuns(token: string, fullName: string): Promise<RunInfo[]> {
  const body = await requestJson<{
    workflow_runs: {
      id: number
      name?: string
      status: string
      conclusion: string | null
      html_url: string
      created_at: string
      event: string
      head_branch?: string
    }[]
  }>(`https://api.github.com/repos/${fullName}/actions/runs?per_page=20`, { headers: ghHeaders(token) })
  return body.workflow_runs.map((run) => ({
    id: run.id,
    name: run.name ?? 'Workflow',
    status: run.status,
    conclusion: run.conclusion,
    htmlUrl: run.html_url,
    createdAt: run.created_at,
    event: run.event,
    branch: run.head_branch ?? '',
  }))
}

function parseMaybe<T>(text: string | undefined, parse: (value: string) => T, fallback: T): T {
  if (!text) return fallback
  try {
    return parse(text)
  } catch {
    return fallback
  }
}

function expiryAt(now: number, seconds: number | undefined): number | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null
  return now + seconds * 1000
}

function parseOauthBody(text: string): OauthTokenBody {
  try {
    return JSON.parse(text) as OauthTokenBody
  } catch {
    throw new Error('GitHub returned an unreadable token response')
  }
}

function githubFailure(status: number, text: string): string {
  try {
    const body = JSON.parse(text) as { message?: unknown }
    if (typeof body.message === 'string' && body.message.trim()) return `${status} ${body.message.trim()}`
  } catch {
    // Response was not JSON.
  }
  const trimmed = text.replace(/\s+/g, ' ').trim()
  return trimmed ? `${status} ${trimmed.slice(0, 180)}` : `Request failed (${status})`
}

function ghHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

async function mapPool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return
  let cursor = 0
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      await fn(items[index])
    }
  })
  await Promise.all(workers)
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Sign-in cancelled'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Sign-in cancelled'))
    }
    signal?.addEventListener('abort', onAbort)
  })
}
