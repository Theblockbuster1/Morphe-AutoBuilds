import { describe, expect, it } from 'vitest'
import {
  buildListTitle,
  draftFromSnapshot,
  findSourceName,
  gitlabProjectChanges,
  packagesInAutoBuild,
  parseGitlabProject,
  parsePatchFile,
  patchSelectionHighlight,
  planCommit,
  pushedPatchOverrides,
  sourceFileNeedsUpdate,
  unifyDraftSources,
  renderDownload,
  renderPatchFile,
  renderSource,
  rewriteGitlabProject,
  selectionOverride,
} from './config'
import type { RemoteSnapshot } from './model'

describe('patch files', () => {
  it('round-trips include, exclude, and options the builder parses', () => {
    const text = ['# keep branding off', '- custom-branding', '+ microg-support', '+ Spoof app version {versionName=19.16.39, spoof=true}', ''].join(
      '\n',
    )
    const parsed = parsePatchFile(text)
    expect(parsed).toEqual([
      { name: 'custom-branding', included: false, options: {} },
      { name: 'microg-support', included: true, options: {} },
      { name: 'Spoof app version', included: true, options: { versionName: '19.16.39', spoof: 'true' } },
    ])
    expect(renderPatchFile(parsed)).toBe(
      ['- custom-branding', '+ microg-support', '+ Spoof app version {versionName=19.16.39, spoof=true}', ''].join('\n'),
    )
  })

  it('omits the file when every patch stays on its default', () => {
    expect(renderPatchFile([])).toBeNull()
  })
})

describe('patch selection highlights', () => {
  const branding = { name: 'custom-branding', default: true, options: [] }
  const spoof = {
    name: 'Spoof app version',
    default: true,
    options: [{ key: 'versionName', defaultValue: '19.16.39' }],
  }
  const excluded = { name: 'custom-branding', included: false, options: {} }

  it('leaves a patch on its default unmarked', () => {
    expect(selectionOverride(branding, true, {})).toBeNull()
    expect(patchSelectionHighlight(null, null)).toEqual({ changed: false, unpushed: false })
  })

  it('marks a departure from the default, and as unpushed when the repository has no override', () => {
    const current = selectionOverride(branding, false, {})
    expect(current).toEqual(excluded)
    expect(patchSelectionHighlight(current, null)).toEqual({ changed: true, unpushed: true })
  })

  it('keeps a pushed customization changed, without the unpushed mark', () => {
    const current = selectionOverride(branding, false, {})
    expect(patchSelectionHighlight(current, excluded)).toEqual({ changed: true, unpushed: false })
  })

  it('marks a return to the default as unpushed when the repository still overrides it', () => {
    expect(patchSelectionHighlight(null, excluded)).toEqual({ changed: false, unpushed: true })
  })

  it('treats an edited option as a change, including one that matches the repository', () => {
    const current = selectionOverride(spoof, true, { versionName: '19.99.1' })
    expect(current).toEqual({
      name: 'Spoof app version',
      included: true,
      options: { versionName: '19.99.1' },
    })
    expect(patchSelectionHighlight(current, null)).toEqual({ changed: true, unpushed: true })
    expect(patchSelectionHighlight(current, current)).toEqual({ changed: true, unpushed: false })
    expect(selectionOverride(spoof, true, { versionName: '19.16.39' })).toBeNull()
  })

  it('reads the committed overrides for the package source', () => {
    const snapshot: RemoteSnapshot = {
      fullName: 'sample/Morphe-AutoBuilds',
      branch: 'main',
      isPrivate: false,
      patchList: [{ app_name: 'youtube', source: 'morphe', extra: {} }],
      archList: [],
      sources: {
        morphe: [{ name: 'morphe' }, { user: 'MorpheApp', repo: 'morphe-cli' }, { user: 'MorpheApp', repo: 'morphe-patches' }],
      },
      sourceText: {},
      patchText: { 'patches/youtube-morphe.txt': '- custom-branding\n' },
      appFiles: [{ path: 'apps/apkmirror/youtube.json', mirror: 'apkmirror', appName: 'youtube', packageName: 'com.google.android.youtube' }],
      workflowYml: '',
      workflowFiles: {},
      workflows: [],
      runs: [],
    }
    expect(pushedPatchOverrides(snapshot, 'com.google.android.youtube', 'https://github.com/MorpheApp/morphe-patches')).toEqual([
      excluded,
    ])
    expect(pushedPatchOverrides(snapshot, 'com.discord', 'MorpheApp/morphe-patches')).toEqual([])
    expect(pushedPatchOverrides(null, 'com.google.android.youtube', 'MorpheApp/morphe-patches')).toEqual([])
  })
})

describe('source and download documents', () => {
  it('writes a Morphe source and a Codeberg provider', () => {
    const text = renderSource({
      packageName: 'de.pixelhouse',
      appName: 'chefkoch',
      displayName: 'Chefkoch',
      sourceName: 'chefkoch',
      sourceRepo: 'RookieZ/campus-android-lab',
      sourceHost: 'codeberg',
      cli: 'morphe',
      arches: ['arm64-v8a'],
      overrides: [],
      newDownload: null,
    })
    const doc = JSON.parse(text) as { provider?: string; repo?: string; user?: string }[]
    expect(doc[1]).toMatchObject({ user: 'MorpheApp', repo: 'morphe-cli' })
    expect(doc[2]).toMatchObject({ provider: 'codeberg', user: 'RookieZ', repo: 'campus-android-lab' })
  })

  it('rewrites an existing source file when the host was stored as GitHub', () => {
    const loaded: RemoteSnapshot = {
      fullName: 'sample/Morphe-AutoBuilds',
      branch: 'main',
      isPrivate: false,
      patchList: [{ app_name: 'soundcloud', source: 'morphe-patches', extra: {} }],
      archList: [{ app_name: 'soundcloud', source: 'morphe-patches', arches: ['arm64-v8a'], extra: {} }],
      sources: {
        'morphe-patches': [
          { name: 'morphe-patches' },
          { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' },
          { user: 'hoodles', repo: 'morphe-patches', tag: 'dev' },
        ],
      },
      sourceText: {},
      patchText: {},
      appFiles: [
        {
          path: 'apps/apkmirror/soundcloud.json',
          mirror: 'apkmirror',
          appName: 'soundcloud',
          packageName: 'com.soundcloud.android',
        },
      ],
      workflowYml: '',
      workflowFiles: {},
      workflows: [],
      runs: [],
    }
    const draft = draftFromSnapshot(loaded).map((item) => ({ ...item, sourceHost: 'codeberg' as const }))
    expect(sourceFileNeedsUpdate(loaded.sources['morphe-patches'], draft[0])).toBe(true)
    const changes = planCommit(loaded, draft)
    const source = changes.find((change) => change.path === 'sources/morphe-patches.json')
    expect(source?.content).toContain('"provider": "codeberg"')
    expect(source?.content).toContain('"tag": "dev"')
    expect(planCommit(loaded, draftFromSnapshot(loaded)).some((change) => change.path === 'sources/morphe-patches.json')).toBe(
      false,
    )
  })

  it('leaves a correctly configured Codeberg source file unchanged', () => {
    const loaded: RemoteSnapshot = {
      fullName: 'sample/Morphe-AutoBuilds',
      branch: 'main',
      isPrivate: false,
      patchList: [{ app_name: 'soundcloud', source: 'morphe-patches', extra: {} }],
      archList: [{ app_name: 'soundcloud', source: 'morphe-patches', arches: ['arm64-v8a'], extra: {} }],
      sources: {
        'morphe-patches': [
          { name: 'morphe-patches' },
          { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' },
          { user: 'hoodles', repo: 'morphe-patches', tag: 'latest', provider: 'codeberg' },
        ],
      },
      sourceText: {},
      patchText: {},
      appFiles: [
        {
          path: 'apps/apkmirror/soundcloud.json',
          mirror: 'apkmirror',
          appName: 'soundcloud',
          packageName: 'com.soundcloud.android',
        },
      ],
      workflowYml: '',
      workflowFiles: {},
      workflows: [],
      runs: [],
    }
    expect(planCommit(loaded, draftFromSnapshot(loaded))).toEqual([])
  })

  it('writes mirror fields the downloaders already read', () => {
    const apkMirror = JSON.parse(
      renderDownload({
        mirror: 'apkmirror',
        org: 'google-inc',
        name: 'youtube',
        type: 'APK',
        arch: 'universal',
        dpi: 'nodpi',
        packageName: 'com.google.android.youtube',
        version: '',
      }),
    )
    expect(apkMirror.package).toBe('com.google.android.youtube')
    expect(apkMirror.org).toBe('google-inc')
    const uptodown = JSON.parse(
      renderDownload({
        mirror: 'uptodown',
        org: '',
        name: 'youtube',
        type: '',
        arch: '',
        dpi: '',
        packageName: 'com.google.android.youtube',
        version: '',
      }),
    )
    expect(uptodown).toEqual({ name: 'youtube', package: 'com.google.android.youtube', version: '' })
  })
})

describe('planCommit', () => {
  const snapshot: RemoteSnapshot = {
    fullName: 'sample/Morphe-AutoBuilds',
    branch: 'main',
    isPrivate: false,
    patchList: [{ app_name: 'youtube', source: 'morphe', extra: {} }],
    archList: [{ app_name: 'youtube', source: 'morphe', arches: ['arm64-v8a'], extra: {} }],
    sources: {
      morphe: [{ name: 'morphe' }, { user: 'MorpheApp', repo: 'morphe-cli' }, { user: 'MorpheApp', repo: 'morphe-patches' }],
    },
    sourceText: {},
    patchText: { 'patches/youtube-morphe.txt': '- custom-branding\n' },
    appFiles: [{ path: 'apps/apkmirror/youtube.json', mirror: 'apkmirror', appName: 'youtube', packageName: 'com.google.android.youtube' }],
    workflowYml: 'GITLAB_PROJECT_ID: "89923420" # bblok/morphe-apps\n',
    workflowFiles: {},
    workflows: [],
    runs: [],
  }

  it('keeps an unchanged configuration out of the commit', () => {
    expect(planCommit(snapshot, draftFromSnapshot(snapshot))).toEqual([])
  })

  it('adds a patch override, a new source, and a download definition', () => {
    const draft = draftFromSnapshot(snapshot)
    draft.push({
      packageName: 'com.discord',
      appName: 'discord',
      displayName: 'Discord',
      sourceName: 'hush',
      sourceRepo: 'Example/Hush',
      sourceHost: 'github',
      cli: 'morphe',
      arches: ['arm64-v8a', 'universal'],
      overrides: [{ name: 'Hide ads', included: false, options: {} }],
      newDownload: {
        mirror: 'apkpure',
        org: '',
        name: 'discord',
        type: '',
        arch: '',
        dpi: '',
        packageName: 'com.discord',
        version: '',
      },
    })
    const changes = planCommit(snapshot, draft)
    const paths = changes.map((change) => change.path).sort()
    expect(paths).toEqual(
      ['apps/apkpure/discord.json', 'arch-config.json', 'patch-config.json', 'patches/discord-hush.txt', 'sources/hush.json'].sort(),
    )
    expect(changes.find((change) => change.path === 'patches/discord-hush.txt')?.content).toBe('- Hide ads\n')
  })

  it('writes one source file when several apps use the same repository', () => {
    const hoodles = 'hoo-dles/morphe-patches'
    const app = (packageName: string, appName: string, sourceName: string) => ({
      packageName,
      appName,
      displayName: appName,
      sourceName,
      sourceRepo: hoodles,
      sourceHost: 'github' as const,
      cli: 'morphe' as const,
      arches: ['arm64-v8a' as const],
      overrides:
        appName === 'soundcloud' ? [{ name: 'Enable SoundCloud Go', included: true, options: {} }] : [],
      newDownload: null,
    })
    const changes = planCommit(snapshot, [
      ...draftFromSnapshot(snapshot),
      app('com.soundcloud.android', 'soundcloud', 'morphe-patches'),
      app('com.amazon.avod.thirdpartyclient', 'prime', 'morphe-patches-2'),
      app('com.linkedin.android', 'linkedin', 'morphe-patches-3'),
    ])
    expect(changes.filter((change) => change.path.startsWith('sources/')).map((change) => change.path)).toEqual([
      'sources/morphe-patches.json',
    ])
    expect(changes.some((change) => change.path.includes('morphe-patches-2') || change.path.includes('morphe-patches-3'))).toBe(false)
    expect(changes.find((change) => change.path === 'patches/soundcloud-morphe-patches.txt')?.content).toBe(
      '+ Enable SoundCloud Go\n',
    )
  })

  it('keeps the release source when a dev build of the same repository is listed first', () => {
    const loaded: RemoteSnapshot = {
      ...snapshot,
      patchList: [{ app_name: 'x-new', source: 'piko', build_name: 'x-twitter', extra: {} }],
      archList: [{ app_name: 'x-new', source: 'piko', arches: ['arm64-v8a'], extra: {} }],
      sources: {
        'piko-dev': [
          { name: 'piko-patches' },
          { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' },
          { user: 'crimera', repo: 'piko', tag: 'dev' },
        ],
        piko: [
          { name: 'piko' },
          { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' },
          { user: 'crimera', repo: 'piko', tag: 'latest' },
        ],
      },
      patchText: { 'patches/x-new-piko.txt': '+ NewX: Restore Twitter branding\n' },
    }
    const draft = draftFromSnapshot(loaded)
    expect(draft.map((entry) => entry.sourceName)).toEqual(['piko'])
    expect(unifyDraftSources(loaded, draft)).toBe(draft)
    expect(findSourceName(loaded, 'crimera/piko')).toBe('piko')
    expect(findSourceName(loaded, 'crimera/piko', 'dev')).toBe('piko-dev')
    const renamed = draft.map((entry) => ({ ...entry, sourceName: 'piko-dev' }))
    expect(unifyDraftSources(loaded, renamed).map((entry) => entry.sourceName)).toEqual(['piko'])
    expect(planCommit(loaded, renamed)).toEqual([])
  })

  it('leaves an app that is already built from the dev source on that source', () => {
    const loaded: RemoteSnapshot = {
      ...snapshot,
      patchList: [{ app_name: 'x-new', source: 'piko-dev', extra: {} }],
      archList: [{ app_name: 'x-new', source: 'piko-dev', arches: ['arm64-v8a'], extra: {} }],
      sources: {
        'piko-dev': [
          { name: 'piko-patches' },
          { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' },
          { user: 'crimera', repo: 'piko', tag: 'dev' },
        ],
        piko: [
          { name: 'piko' },
          { user: 'MorpheApp', repo: 'morphe-cli', tag: 'latest' },
          { user: 'crimera', repo: 'piko', tag: 'latest' },
        ],
      },
      patchText: {},
    }
    expect(unifyDraftSources(loaded, draftFromSnapshot(loaded)).map((entry) => entry.sourceName)).toEqual(['piko-dev'])
  })

  it('deletes a patch file when the app leaves the build', () => {
    const changes = planCommit(snapshot, [])
    expect(changes.find((change) => change.path === 'patches/youtube-morphe.txt')).toEqual({
      path: 'patches/youtube-morphe.txt',
      content: null,
    })
  })

  it('leaves an unchanged repository alone when patch files and arch rows do not round-trip', () => {
    const loaded: RemoteSnapshot = {
      ...snapshot,
      patchList: [
        { app_name: 'youtube-music', source: 'morphe', extra: {} },
        { app_name: 'x-new', source: 'piko', build_name: 'x-twitter', extra: {} },
      ],
      archList: [
        { app_name: 'youtube-music', source: 'morphe', arches: ['arm64-v8a'], extra: {} },
        { app_name: 'x-new', source: 'piko-dev', arches: ['arm64-v8a'], extra: {} },
      ],
      patchText: {
        'patches/youtube-music-morphe.txt': '-AddResourcesPatch\n',
        'patches/x-new-piko.txt': '+ NewX: Restore Twitter branding\n',
        'patches/orphan.txt': '- leave this file\n',
      },
    }
    expect(planCommit(loaded, draftFromSnapshot(loaded))).toEqual([])
  })

  it('drops an app from the build without deleting patch files the build never listed', () => {
    const loaded: RemoteSnapshot = {
      ...snapshot,
      patchList: [
        { app_name: 'youtube-music', source: 'morphe', extra: {} },
        { app_name: 'x-new', source: 'piko', build_name: 'x-twitter', extra: {} },
      ],
      archList: [
        { app_name: 'youtube-music', source: 'morphe', arches: ['arm64-v8a'], extra: {} },
        { app_name: 'x-new', source: 'piko-dev', arches: ['arm64-v8a'], extra: {} },
      ],
      patchText: {
        'patches/youtube-music-morphe.txt': '-AddResourcesPatch\n',
        'patches/x-new-piko.txt': '+ NewX: Restore Twitter branding\n',
        'patches/orphan.txt': '- leave this file\n',
      },
    }
    const draft = draftFromSnapshot(loaded).filter((entry) => entry.appName !== 'youtube-music')
    const changes = planCommit(loaded, draft)
    expect(changes.map((change) => change.path).sort()).toEqual(
      ['arch-config.json', 'patch-config.json', 'patches/youtube-music-morphe.txt'].sort(),
    )
    expect(changes.find((change) => change.path === 'patches/youtube-music-morphe.txt')?.content).toBeNull()
    expect(changes.find((change) => change.path === 'arch-config.json')?.content).toContain('piko-dev')
  })
})

describe('buildListTitle', () => {
  it('says Auto build when the list matches a repository', () => {
    expect(buildListTitle({ hasSnapshot: true, draftCount: 4, changeCount: 0 })).toBe('Auto build')
  })

  it('says Draft when files would change, or when the list has no repository yet', () => {
    expect(buildListTitle({ hasSnapshot: true, draftCount: 4, changeCount: 2 })).toBe('Draft')
    expect(buildListTitle({ hasSnapshot: false, draftCount: 1, changeCount: 0 })).toBe('Draft')
    expect(buildListTitle({ hasSnapshot: false, draftCount: 0, changeCount: 0 })).toBe('Auto build')
  })
})

describe('packagesInAutoBuild', () => {
  const snapshot: RemoteSnapshot = {
    fullName: 'sample/Morphe-AutoBuilds',
    branch: 'main',
    isPrivate: false,
    patchList: [{ app_name: 'youtube', source: 'morphe', extra: {} }],
    archList: [],
    sources: {},
    sourceText: {},
    patchText: {},
    appFiles: [
      { path: 'apps/apkmirror/youtube.json', mirror: 'apkmirror', appName: 'youtube', packageName: 'com.google.android.youtube' },
      { path: 'apps/apkmirror/spotify.json', mirror: 'apkmirror', appName: 'spotify', packageName: 'com.spotify.music' },
    ],
    workflowYml: '',
    workflowFiles: {},
    workflows: [],
    runs: [],
  }

  it('keeps the repository build and anything added in the draft', () => {
    const draft = draftFromSnapshot(snapshot)
    draft.push({
      packageName: 'com.discord',
      appName: 'discord',
      displayName: 'Discord',
      sourceName: 'hush',
      sourceRepo: null,
      sourceHost: 'github',
      cli: 'morphe',
      arches: ['arm64-v8a'],
      overrides: [],
      newDownload: null,
    })
    expect([...packagesInAutoBuild(snapshot, draft)].sort()).toEqual([
      'com.discord',
      'com.google.android.youtube',
    ])
  })

  it('keeps an app that is still in the repository after it leaves the draft', () => {
    expect(packagesInAutoBuild(snapshot, [])).toEqual(new Set(['com.google.android.youtube']))
  })
})

describe('parseGitlabProject', () => {
  it('reads the project id and the path comment', () => {
    expect(parseGitlabProject('GITLAB_PROJECT_ID: "89923420" # bblok/morphe-apps\n')).toEqual({
      id: '89923420',
      path: 'bblok/morphe-apps',
    })
    expect(parseGitlabProject('name: nothing')).toBeNull()
  })
})

describe('rewriteGitlabProject', () => {
  it('replaces every project id and keeps the rest of the file', () => {
    const text = [
      'env:',
      '  GITLAB_TOKEN: ${{ secrets.GITLAB_TOKEN }}',
      '  GITLAB_PROJECT_ID: "88812153" # Could use a secret instead',
      'run: echo hi',
      '  GITLAB_PROJECT_ID: "88812153"',
      '',
    ].join('\n')
    const next = rewriteGitlabProject(text, { id: '123', path: 'ada/morphe-apps' })
    expect(next.match(/GITLAB_PROJECT_ID: "123" # ada\/morphe-apps/g)).toHaveLength(2)
    expect(next).toContain('echo hi')
    expect(gitlabProjectChanges({ '.github/workflows/patch.yml': text, 'README.md': text }, { id: '123', path: 'ada/morphe-apps' })).toEqual([
      { path: '.github/workflows/patch.yml', content: next },
    ])
  })
})
