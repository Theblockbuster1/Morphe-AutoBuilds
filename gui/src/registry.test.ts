import { describe, expect, it } from 'vitest'
import { coverageFor, normalizeCommunity, normalizeOfficial } from './registry'

describe('normalize indexes', () => {
  it('groups official patches by package and keeps experimental targets', () => {
    const bundle = normalizeOfficial({
      patches: [
        {
          name: 'Hide ads',
          description: 'Removes ads',
          default: true,
          options: [{ key: 'hide', title: 'Hide', type: 'kotlin.Boolean', default: false }],
          compatiblePackages: [
            {
              packageName: 'com.google.android.youtube',
              targets: [{ version: '21.49.128', isExperimental: true, versionCodes: { ARM64_V8A: 10 } }],
            },
          ],
        },
      ],
    })
    expect(bundle.patches[0].packageName).toBe('com.google.android.youtube')
    expect(bundle.patches[0].items[0].options[0].key).toBe('hide')
    expect(bundle.patches[0].items[0].targets[0].isExperimental).toBe(true)
  })

  it('resolves community compatiblePackagesKey against the catalog', () => {
    const bundles = normalizeCommunity({
      compatibilities: [{ packageName: 'de.pixelhouse', targets: [{ version: '1.2.3' }] }],
      bundles: [
        {
          source: 'codeberg',
          repo: 'RookieZ/campus-android-lab',
          name: 'RookieZ',
          patches: [{ name: 'Remove ads', default: true, compatiblePackagesKey: 0 }],
        },
      ],
    })
    expect(bundles[0].host).toBe('codeberg')
    expect(bundles[0].patches[0]).toMatchObject({
      packageName: 'de.pixelhouse',
      items: [{ name: 'Remove ads', defaultIncluded: true, targets: [{ version: '1.2.3', isExperimental: false }] }],
    })
    const index = coverageFor({ fetchedAt: 0, apps: [], bundles }, new Set(['community']))
    expect(index.get('de.pixelhouse')?.[0].bundle.name).toBe('RookieZ')
  })
})
