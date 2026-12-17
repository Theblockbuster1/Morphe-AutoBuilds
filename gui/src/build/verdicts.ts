import type { InstalledApp, Verdict, VersionTarget } from './model'

export interface InstalledVersion {
  versionName: string | null
  versionCode: number | null
}

const RANK: Verdict[] = ['supported', 'experimental', 'untested', 'too-new', 'too-old', 'no-patches']

export function compareVersions(a: string, b: string): number {
  const as = numbers(a)
  const bs = numbers(b)
  const length = Math.max(as.length, bs.length)
  for (let i = 0; i < length; i++) {
    const diff = (as[i] ?? 0) - (bs[i] ?? 0)
    if (diff !== 0) return diff < 0 ? -1 : 1
  }
  return 0
}

export function verdictFor(installed: InstalledVersion | null, targets: VersionTarget[]): Verdict {
  if (targets.length === 0) return 'untested'
  if (!installed) return 'untested'

  let stable = false
  let experimental = false
  for (const target of targets) {
    if (!versionMatches(installed, target)) continue
    if (target.isExperimental) experimental = true
    else stable = true
  }
  if (stable) return 'supported'
  if (experimental) return 'experimental'

  const names = targets.map((target) => target.version).filter((version) => numbers(version).length > 0)
  if (installed.versionName && numbers(installed.versionName).length > 0 && names.length > 0) {
    const compared = names.map((version) => compareVersions(installed.versionName as string, version))
    if (compared.every((value) => value > 0)) return 'too-new'
    if (compared.every((value) => value < 0)) return 'too-old'
  }
  return 'untested'
}

export function bestVerdict(verdicts: Verdict[]): Verdict {
  if (verdicts.length === 0) return 'no-patches'
  return RANK.find((item) => verdicts.includes(item)) ?? 'no-patches'
}

export function verdictRank(verdict: Verdict): number {
  return RANK.indexOf(verdict)
}

export function installedVersion(app: InstalledApp | null): InstalledVersion | null {
  if (!app) return null
  return { versionName: app.versionName, versionCode: app.versionCode }
}

function versionMatches(installed: InstalledVersion, target: VersionTarget): boolean {
  if (installed.versionCode != null) {
    const codes = versionCodes(target.versionCodes)
    if (codes.includes(installed.versionCode)) return true
  }
  if (!installed.versionName || !target.version) return false
  return installed.versionName.trim().toLowerCase() === target.version.trim().toLowerCase()
}

function versionCodes(value: VersionTarget['versionCodes']): number[] {
  if (value == null) return []
  if (typeof value === 'number') return [value]
  return Object.values(value).filter((item): item is number => typeof item === 'number')
}

function numbers(version: string): number[] {
  return version
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map((part) => Number(part))
}
