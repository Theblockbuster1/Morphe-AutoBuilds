import { describe, expect, it } from 'vitest'
import { parseCommunityIndex } from './normalize'

describe('community patch defaults', () => {
  it('leaves a patch off when the crawl omits default', () => {
    const { value } = parseCommunityIndex(
      {
        bundles: [
          {
            repo: 'crimera/piko',
            patches: [
              { name: 'NewX: Clone', description: 'Install alongside the original app.' },
              { name: 'NewX: Remove ads', default: true },
            ],
          },
        ],
      },
      () => [],
    )

    const patches = Object.fromEntries(value.bundles[0].patches.map((patch) => [patch.name, patch.default]))
    expect(patches).toEqual({
      'NewX: Clone': false,
      'NewX: Remove ads': true,
    })
  })
})
