import { describe, expect, it } from 'vitest'
import type { BundleEntry } from '@/registry/schema'
import type { DraftEntry } from './model'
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

  it('numbers a different repository that would otherwise slug the same way', () => {
    const other = { ...hoodles, repo: 'someone/morphe-patches', sourceId: 'custom:someone' }
    const draft = [entry('com.soundcloud.android', 'morphe-patches', 'hoo-dles/morphe-patches')]
    expect(sourceIdentity(other, null, draft, 'com.example').sourceName).toBe('morphe-patches-2')
  })
})
