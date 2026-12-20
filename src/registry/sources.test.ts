import { describe, expect, it } from 'vitest'
import { renderSource } from '@/build/config'
import { sourceIdentity } from '@/build/source'
import type { DraftEntry } from '@/build/model'
import type { PatchSource } from './schema'
import { convert } from './sync'
import { addSourceDeepLink, bareRepoFallbacks, canonicalRepo, resolveInput, sameRepository } from './sources'

const community: PatchSource = {
  id: 'community',
  kind: 'community',
  name: 'Community index',
  repo: null,
  indexUrl: 'https://morphe-patches.software/data/bundles.json',
  enabled: true,
  addedAt: 0,
  lastSyncAt: null,
  lastSyncError: null,
  version: null,
  bundleCount: 0,
  patchCount: 0,
  uid: 2,
}

describe('resolveInput', () => {
  it('accepts a Codeberg repository and fetches its raw patch list', () => {
    const resolved = resolveInput('https://codeberg.org/hoodles/morphe-patches')
    expect(resolved.error).toBeUndefined()
    expect(resolved.repo).toBe('https://codeberg.org/hoodles/morphe-patches')
    expect(resolved.displayName).toBe('hoodles/morphe-patches')
    expect(resolved.candidates[0]).toBe(
      'https://codeberg.org/hoodles/morphe-patches/raw/branch/main/patches-list.json',
    )
    expect(resolved.candidates).toContain(
      'https://codeberg.org/hoodles/morphe-patches/raw/branch/main/patches-bundle.json',
    )
  })

  it('accepts a Codeberg link without a scheme, and a .git suffix', () => {
    const plain = resolveInput('codeberg.org/hoodles/morphe-patches')
    const dotted = resolveInput('https://codeberg.org/hoodles/morphe-patches.git')
    expect(plain.repo).toBe('https://codeberg.org/hoodles/morphe-patches')
    expect(dotted.repo).toBe(plain.repo)
    expect(sameRepository(plain.repo!, dotted.repo!)).toBe(true)
  })

  it('keeps the repository when the input is already a raw Codeberg JSON file', () => {
    const resolved = resolveInput(
      'https://codeberg.org/hoodles/morphe-patches/raw/branch/main/patches-list.json',
    )
    expect(resolved.repo).toBe('https://codeberg.org/hoodles/morphe-patches')
    expect(resolved.candidates).toEqual([
      'https://codeberg.org/hoodles/morphe-patches/raw/branch/main/patches-list.json',
    ])
  })

  it('still treats a bare owner/repo as GitHub', () => {
    const resolved = resolveInput('crimera/piko')
    expect(resolved.repo).toBe('crimera/piko')
    expect(resolved.candidates[0]).toBe('https://raw.githubusercontent.com/crimera/piko/main/patches-list.json')
  })

  it('falls back from a bare owner/repo to Codeberg and GitLab', () => {
    const fallbacks = bareRepoFallbacks('hoodles/morphe-patches')
    expect(fallbacks.map((item) => item.repo)).toEqual([
      'https://codeberg.org/hoodles/morphe-patches',
      'https://gitlab.com/hoodles/morphe-patches',
    ])
    expect(bareRepoFallbacks('https://codeberg.org/hoodles/morphe-patches')).toEqual([])
  })

  it('stores a GitLab URL with its host, including a nested project', () => {
    expect(resolveInput('https://gitlab.com/owner/repo').repo).toBe('https://gitlab.com/owner/repo')
    expect(resolveInput('gitlab.com/owner/repo').candidates[0]).toBe(
      'https://gitlab.com/owner/repo/-/raw/main/patches-list.json',
    )
    expect(resolveInput('https://gitlab.com/spartan-lab/morphe/waze-custom-patches/-/raw/main/patches-list.json').repo).toBe(
      'https://gitlab.com/spartan-lab/morphe/waze-custom-patches',
    )
  })

  it('rejects a host it cannot read a repository from', () => {
    expect(resolveInput('https://example.com/owner/repo').error).toMatch(/Codeberg/)
  })
})

describe('community hosts', () => {
  it('writes a Codeberg community bundle as a Codeberg source', () => {
    const { bundles } = convert(
      community,
      {
        bundles: [
          {
            source: 'codeberg',
            repo: 'hoodles/morphe-patches',
            name: 'Hoodles',
            patches: [{ name: 'Spoof', default: true }],
          },
        ],
        compatibilities: [],
      },
      [],
    )
    expect(bundles[0].repo).toBe('https://codeberg.org/hoodles/morphe-patches')
    const identity = sourceIdentity(bundles[0], null, [], 'com.example.app')
    expect(identity).toMatchObject({ sourceRepo: 'hoodles/morphe-patches', sourceHost: 'codeberg' })
    const text = renderSource(draftFrom(identity))
    const doc = JSON.parse(text) as { provider?: string; user?: string; repo?: string }[]
    expect(doc[2]).toMatchObject({ provider: 'codeberg', user: 'hoodles', repo: 'morphe-patches' })
  })

  it('keeps a nested GitLab project path', () => {
    expect(canonicalRepo('gitlab', 'spartan-lab/morphe/waze-custom-patches')).toBe(
      'https://gitlab.com/spartan-lab/morphe/waze-custom-patches',
    )
    const { bundles } = convert(
      community,
      {
        bundles: [
          {
            source: 'gitlab',
            repo: 'spartan-lab/morphe/waze-custom-patches',
            name: 'Waze',
            patches: [{ name: 'Spoof', default: true }],
          },
        ],
        compatibilities: [],
      },
      [],
    )
    const identity = sourceIdentity(bundles[0], null, [], 'com.example.app')
    expect(identity).toMatchObject({
      sourceRepo: 'spartan-lab/morphe/waze-custom-patches',
      sourceHost: 'gitlab',
    })
    const doc = JSON.parse(renderSource(draftFrom(identity))) as { provider?: string; project?: string }[]
    expect(doc[2]).toMatchObject({ provider: 'gitlab', project: 'spartan-lab/morphe/waze-custom-patches' })
  })

  it('leaves a GitHub community bundle as owner/repo', () => {
    const { bundles } = convert(
      community,
      {
        bundles: [{ source: 'github', repo: 'crimera/piko', name: 'Piko', patches: [{ name: 'Spoof', default: true }] }],
        compatibilities: [],
      },
      [],
    )
    expect(bundles[0].repo).toBe('crimera/piko')
    expect(sourceIdentity(bundles[0], null, [], 'com.example.app').sourceHost).toBe('github')
  })
})

describe('addSourceDeepLink', () => {
  it('names Codeberg in the Morphe add-source link', () => {
    expect(addSourceDeepLink('https://codeberg.org/hoodles/morphe-patches')).toBe(
      'https://morphe.software/add-source?codeberg=hoodles%2Fmorphe-patches',
    )
  })

  it('keeps a bare repository on GitHub', () => {
    expect(addSourceDeepLink('crimera/piko')).toBe('https://morphe.software/add-source?github=crimera%2Fpiko')
  })
})

function draftFrom(identity: { sourceName: string; sourceRepo: string | null; sourceHost: DraftEntry['sourceHost'] }): DraftEntry {
  return {
    packageName: 'com.example.app',
    appName: 'example',
    displayName: 'Example',
    sourceName: identity.sourceName,
    sourceRepo: identity.sourceRepo,
    sourceHost: identity.sourceHost,
    cli: 'morphe',
    arches: ['arm64-v8a'],
    overrides: [],
    newDownload: null,
  }
}
