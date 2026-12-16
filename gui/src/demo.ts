import { parseArchConfig, parsePatchConfig } from './config'
import type { RemoteSnapshot, RunInfo, WorkflowInfo } from './model'

const FILES: Record<string, string> = {
  'patch-config.json': `${JSON.stringify(
    { patch_list: [{ app_name: 'youtube', source: 'morphe' }] },
    null,
    2,
  )}\n`,
  'arch-config.json': `${JSON.stringify(
    [{ app_name: 'youtube', source: 'morphe', arches: ['arm64-v8a'] }],
    null,
    2,
  )}\n`,
  'sources/morphe.json': `${JSON.stringify(
    [
      { name: 'morphe' },
      { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' },
      { user: 'MorpheApp', repo: 'morphe-patches', tag: 'latest' },
    ],
    null,
    4,
  )}\n`,
  'apps/apkmirror/youtube.json': `${JSON.stringify(
    {
      org: 'google-inc',
      name: 'youtube',
      type: 'APK',
      arch: 'universal',
      dpi: 'nodpi',
      package: 'com.google.android.youtube',
      version: '',
    },
    null,
    4,
  )}\n`,
  '.github/workflows/patch.yml': 'GITLAB_PROJECT_ID: "89923420" # bblok/morphe-apps\n',
}

export interface DemoState {
  files: Map<string, string>
  workflows: WorkflowInfo[]
  runs: RunInfo[]
}

export function createDemoState(): DemoState {
  return {
    files: new Map(Object.entries(FILES)),
    workflows: [
      { id: 1, name: 'Auto Build and Release Morphe', path: '.github/workflows/patch.yml', state: 'active' },
      { id: 2, name: 'Manual Patch and Update', path: '.github/workflows/manual-patch.yml', state: 'active' },
    ],
    runs: [
      {
        id: 100,
        name: 'Auto Build and Release Morphe',
        status: 'completed',
        conclusion: 'success',
        htmlUrl: 'https://github.com/Theblockbuster1/Morphe-AutoBuilds/actions',
        createdAt: new Date(Date.now() - 86_400_000).toISOString(),
        event: 'schedule',
        branch: 'main',
      },
    ],
  }
}

export function demoSnapshot(state: DemoState): RemoteSnapshot {
  const sources: Record<string, unknown> = {}
  const sourceText: Record<string, string> = {}
  const patchText: Record<string, string> = {}
  const appFiles: RemoteSnapshot['appFiles'] = []
  for (const [path, text] of state.files) {
    if (path.startsWith('sources/') && path.endsWith('.json')) {
      sourceText[path] = text
      sources[path.slice('sources/'.length, -'.json'.length)] = JSON.parse(text)
    } else if (path.startsWith('patches/') && path.endsWith('.txt')) {
      patchText[path] = text
    } else if (path.startsWith('apps/') && path.endsWith('.json')) {
      const match = path.match(/^apps\/([^/]+)\/([^/]+)\.json$/)
      const json = JSON.parse(text) as { package?: string }
      if (match && json.package) {
        appFiles.push({ path, mirror: match[1], appName: match[2], packageName: json.package })
      }
    }
  }
  return {
    fullName: 'sample/Morphe-AutoBuilds',
    branch: 'main',
    isPrivate: false,
    patchList: parsePatchConfig(state.files.get('patch-config.json') ?? '{"patch_list":[]}'),
    archList: parseArchConfig(state.files.get('arch-config.json') ?? '[]'),
    sources,
    sourceText,
    patchText,
    appFiles,
    workflowYml: state.files.get('.github/workflows/patch.yml') ?? '',
    workflows: state.workflows.map((workflow) => ({ ...workflow })),
    runs: state.runs.map((run) => ({ ...run })),
  }
}

export function applyDemoCommit(state: DemoState, changes: { path: string; content: string | null }[]): void {
  for (const change of changes) {
    if (change.content == null) state.files.delete(change.path)
    else state.files.set(change.path, change.content)
  }
}

export function applyDemoDispatch(state: DemoState, workflow: string, inputs: Record<string, string>): void {
  const known = state.workflows.find((item) => item.path.endsWith(workflow) || item.path === workflow)
  state.runs.unshift({
    id: Date.now(),
    name: known?.name ?? workflow,
    status: 'queued',
    conclusion: null,
    htmlUrl: 'https://github.com/Theblockbuster1/Morphe-AutoBuilds/actions',
    createdAt: new Date().toISOString(),
    event: 'workflow_dispatch',
    branch: inputs.architecture ? `manual ${inputs.app_name}` : 'main',
  })
}
