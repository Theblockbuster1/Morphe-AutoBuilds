import { describe, expect, it } from 'vitest'
import type { BundleEntry } from '@/registry/schema'
import type { DraftEntry, RemoteSnapshot } from './model'
import { sourceIdentity } from './source'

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

  it('numbers a different repository that would otherwise slug the same way', () => {
    const other = { ...hoodles, repo: 'someone/morphe-patches', sourceId: 'custom:someone' }
    const draft = [entry('com.soundcloud.android', 'morphe-patches', 'hoo-dles/morphe-patches')]
    expect(sourceIdentity(other, null, draft, 'com.example').sourceName).toBe('morphe-patches-2')
  })
})
