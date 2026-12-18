import { describe, expect, it } from 'vitest'
import type { RegistryIndex } from '@/core/compatibility'
import type { BundleEntry, PatchEntry } from '@/registry/schema'
import { emptyPatchListMessage, groupsFor, patchMatchesList } from './groups'

function bundle(id: string): BundleEntry {
  return { id, name: id, repo: `${id}/repo` } as BundleEntry
}

function patch(id: string, name: string): PatchEntry {
  return { id, name } as PatchEntry
}

describe('groupsFor', () => {
  const morphe = bundle('official')
  const other = bundle('community:other')
  const index = {
    byPackage: new Map([
      [
        'com.google.android.youtube',
        [
          { patch: patch('ads', 'Hide ads'), bundle: morphe },
          { patch: patch('other-ads', 'Hide ads'), bundle: other },
        ],
      ],
    ]),
    universal: [
      { patch: patch('clone', 'Clone app'), bundle: morphe },
      { patch: patch('foreign', 'Spoof signature'), bundle: bundle('community:only-universal') },
    ],
    allPackages: new Set<string>(),
    snapshot: {},
  } as unknown as RegistryIndex

  it('keeps universal patches with the bundle that patches this app', () => {
    const groups = groupsFor(index, 'com.google.android.youtube')
    const official = groups.find((group) => group.bundle.id === 'official')
    expect(official?.patches.map((item) => item.name)).toEqual(['Hide ads'])
    expect(official?.universal.map((item) => item.name)).toEqual(['Clone app'])
  })

  it('leaves out universal patches from a bundle that does not patch this app', () => {
    const groups = groupsFor(index, 'com.google.android.youtube')
    expect(groups.map((group) => group.bundle.id).sort()).toEqual(['community:other', 'official'])
    expect(groups.every((group) => group.universal.every((item) => item.name !== 'Spoof signature'))).toBe(true)
  })
})

describe('patch list search and filters', () => {
  const patch = {
    name: 'Spoof app version',
    description: 'Tricks the app into a newer version.',
    options: [{ key: 'versionName', title: 'Version name', description: 'The version string to report.' }],
  }
  const on = { included: true, changed: false, unpushed: false }

  it('matches a name, a description, or an option, ignoring case', () => {
    expect(patchMatchesList(patch, 'spoof', 'all', on)).toBe(true)
    expect(patchMatchesList(patch, 'TRICKS', 'all', on)).toBe(true)
    expect(patchMatchesList(patch, 'version string', 'all', on)).toBe(true)
    expect(patchMatchesList(patch, 'playlist', 'all', on)).toBe(false)
    expect(patchMatchesList(patch, '   ', 'all', on)).toBe(true)
  })

  it('applies the switch and highlight filters on top of the search', () => {
    const changed = { included: false, changed: true, unpushed: true }
    expect(patchMatchesList(patch, '', 'on', changed)).toBe(false)
    expect(patchMatchesList(patch, '', 'off', changed)).toBe(true)
    expect(patchMatchesList(patch, '', 'changed', changed)).toBe(true)
    expect(patchMatchesList(patch, '', 'unpushed', on)).toBe(false)
    expect(patchMatchesList(patch, 'playlist', 'off', changed)).toBe(false)
  })

  it('describes an empty search or filter', () => {
    expect(emptyPatchListMessage('queue', 'all')).toBe('No patches match “queue”.')
    expect(emptyPatchListMessage('queue', 'on')).toBe('No patches match “queue” with this filter.')
    expect(emptyPatchListMessage('', 'changed')).toBe('No patches are changed from the default.')
    expect(emptyPatchListMessage('', 'unpushed')).toBe('No unpushed patch changes.')
  })
})
