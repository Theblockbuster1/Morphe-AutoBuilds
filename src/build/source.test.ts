import { describe, expect, it } from 'vitest'
import type { BundleEntry } from '@/registry/schema'
import type { DraftEntry, RemoteSnapshot } from './model'
import { hostFor, reconcileDraftHosts, sourceIdentity } from './source'

function entry(packageName: string, sourceName: string, sourceRepo: string): DraftEntry {
  return {
    packageName,
    appName: packageName,
    displayName: packageName,
    sourceName,
    sourceRepo,
    sourceHost: 'github',
    cli: 'morphe',
    arches: ['arm64-v8a'],
    overrides: [],
    newDownload: null,
  }
}

const hoodles = {
  repo: 'https://github.com/hoo-dles/morphe-patches',
  sourceId: 'custom:hoo-dles/morphe-patches',
  name: 'hoo-dles/morphe-patches',
} as BundleEntry

describe('sourceIdentity', () => {
  it('reuses the name already given to that repository', () => {
    const draft = [entry('com.soundcloud.android', 'morphe-patches', 'hoo-dles/morphe-patches')]
    expect(sourceIdentity(hoodles, null, draft, 'com.amazon.avod.thirdpartyclient').sourceName).toBe('morphe-patches')
  })

  it('attaches a new app to the release file when a dev build of that repository also exists', () => {
    const snapshot = {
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
    } as unknown as RemoteSnapshot
    const bundle = { repo: 'https://github.com/crimera/piko', sourceId: 'custom:crimera/piko', name: 'crimera/piko' } as BundleEntry
    expect(sourceIdentity(bundle, snapshot, [], 'com.twitter.android').sourceName).toBe('piko')
  })

  it('reads the host from the repository URL', () => {
    expect(hostFor('https://codeberg.org/hoodles/morphe-patches')).toBe('codeberg')
    expect(hostFor('codeberg.org/hoodles/morphe-patches')).toBe('codeberg')
    expect(hostFor('https://gitlab.com/group/repo')).toBe('gitlab')
    expect(hostFor('https://github.com/acme/codeberg-patches')).toBe('github')
    expect(hostFor('acme/codeberg-patches')).toBe('github')
  })

  it('keeps a Codeberg repository on Codeberg when naming the source file', () => {
    const bundle = {
      repo: 'https://codeberg.org/hoodles/morphe-patches',
      sourceId: 'community',
      name: 'Hoodles',
    } as BundleEntry
    expect(sourceIdentity(bundle, null, [], 'com.example.app')).toMatchObject({
      sourceRepo: 'hoodles/morphe-patches',
      sourceHost: 'codeberg',
    })
  })

  it('upgrades a GitHub draft when the index knows the repository is on Codeberg', () => {
    const draft = [entry('com.soundcloud.android', 'morphe-patches', 'hoodles/morphe-patches')]
    const next = reconcileDraftHosts(draft, [{ repo: 'https://codeberg.org/hoodles/morphe-patches' }])
    expect(next[0].sourceHost).toBe('codeberg')
  })

  it('keeps an explicit Codeberg host when the index only has a bare repository', () => {
    const draft = [{ ...entry('com.soundcloud.android', 'morphe-patches', 'hoodles/morphe-patches'), sourceHost: 'codeberg' as const }]
    const next = reconcileDraftHosts(draft, [{ repo: 'hoodles/morphe-patches' }])
    expect(next).toBe(draft)
    expect(next[0].sourceHost).toBe('codeberg')
  })

  it('numbers a different repository that would otherwise slug the same way', () => {
    const other = { ...hoodles, repo: 'someone/morphe-patches', sourceId: 'custom:someone' }
    const draft = [entry('com.soundcloud.android', 'morphe-patches', 'hoo-dles/morphe-patches')]
    expect(sourceIdentity(other, null, draft, 'com.example').sourceName).toBe('morphe-patches-2')
  })
})
