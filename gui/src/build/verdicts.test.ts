import { describe, expect, it } from 'vitest'
import { bestVerdict, compareVersions, verdictFor } from './verdicts'
import type { VersionTarget } from './model'

const stable = (version: string, codes?: number): VersionTarget => ({
  version,
  versionCodes: codes == null ? null : { ARM64_V8A: codes },
  isExperimental: false,
})

const experimental = (version: string): VersionTarget => ({
  version,
  versionCodes: null,
  isExperimental: true,
})

describe('compareVersions', () => {
  it('orders dotted versions numerically', () => {
    expect(compareVersions('21.9.1', '21.10.0')).toBe(-1)
    expect(compareVersions('21.35.448', '21.35.448')).toBe(0)
    expect(compareVersions('2026.50.0', '2026.40.0')).toBe(1)
  })
})

describe('verdictFor', () => {
  const targets = [stable('21.35.448', 154), experimental('21.49.128'), stable('20.26.46')]

  it('matches a stable version name', () => {
    expect(verdictFor({ versionName: '21.35.448', versionCode: null }, targets)).toBe('supported')
  })

  it('matches a version code when the name differs', () => {
    expect(verdictFor({ versionName: '21.35.448-extra', versionCode: 154 }, targets)).toBe('supported')
  })

  it('reports experimental when only an experimental target matches', () => {
    expect(verdictFor({ versionName: '21.49.128', versionCode: null }, targets)).toBe('experimental')
  })

  it('prefers supported when a version is both stable and experimental', () => {
    const mixed = [stable('9.15.51'), experimental('9.15.51')]
    expect(verdictFor({ versionName: '9.15.51', versionCode: null }, mixed)).toBe('supported')
  })

  it('reports too new and too old from the declared range', () => {
    expect(verdictFor({ versionName: '30.0.0', versionCode: null }, targets)).toBe('too-new')
    expect(verdictFor({ versionName: '18.0.0', versionCode: null }, targets)).toBe('too-old')
  })

  it('reports untested when patches declare no versions', () => {
    expect(verdictFor({ versionName: '1.0', versionCode: 1 }, [])).toBe('untested')
  })

  it('reports untested when the device version is unknown', () => {
    expect(verdictFor(null, targets)).toBe('untested')
  })
})

describe('bestVerdict', () => {
  it('picks the most useful verdict across sources', () => {
    expect(bestVerdict(['too-old', 'experimental', 'too-new'])).toBe('experimental')
    expect(bestVerdict([])).toBe('no-patches')
  })
})
