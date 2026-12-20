import type { BundleEntry } from '@/registry/schema'
import { canonicalSourceName, findSourceName, slugify, uniqueSlug } from './config'
import type { DraftEntry, Host, RemoteSnapshot } from './model'

export function cleanRepo(repo: string): string {
  return repo
    .trim()
    .replace(/^https?:\/\/(www\.)?(github\.com|gitlab\.com|codeberg\.org)\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
}

export function hostFor(repo: string): Host {
  const lower = repo.trim().toLowerCase()
  if (/(?:^|\/\/|@)(?:www\.)?codeberg\.org\//.test(lower)) return 'codeberg'
  if (/(?:^|\/\/|@)(?:www\.)?gitlab\.com\//.test(lower)) return 'gitlab'
  return 'github'
}

export function sourceIdentity(
  bundle: BundleEntry,
  snapshot: RemoteSnapshot | null,
  draft: DraftEntry[],
  packageName: string,
): { sourceName: string; sourceRepo: string | null; sourceHost: Host; cli: 'morphe' | 'revanced' } {
  const sourceRepo = bundle.repo ? cleanRepo(bundle.repo) : null
  const sourceHost = bundle.repo ? hostFor(bundle.repo) : 'github'
  const cli = sourceRepo && /revanced/i.test(sourceRepo) ? 'revanced' : 'morphe'
  if (sourceRepo && snapshot) {
    const known = findSourceName(snapshot, sourceRepo)
    if (known) return { sourceName: known, sourceRepo, sourceHost, cli }
  }
  if (sourceRepo) {
    const shared = draft.filter((entry) => entry.sourceRepo && sameRepo(entry.sourceRepo, sourceRepo))
    if (shared.length > 0) {
      return {
        sourceName: canonicalSourceName(
          sourceRepo,
          shared.map((entry) => entry.sourceName),
          snapshot,
        ),
        sourceRepo,
        sourceHost,
        cli,
      }
    }
  }
  const used = new Set<string>([...Object.keys(snapshot?.sources ?? {}), ...draft.map((entry) => entry.sourceName)])
  for (const entry of draft) {
    if (entry.packageName === packageName) used.delete(entry.sourceName)
  }
  const base = bundle.sourceId === 'official' ? 'morphe' : slugify(sourceRepo?.split('/').pop() || bundle.name)
  return { sourceName: uniqueSlug(base, used), sourceRepo, sourceHost, cli }
}

function sameRepo(a: string, b: string): boolean {
  return cleanRepo(a).toLowerCase() === cleanRepo(b).toLowerCase()
}

/**
 * Copy the host the patch index already knows onto a draft that still says GitHub.
 *
 * Auto-build source files written before Codeberg and GitLab were recorded omit
 * `provider`, so loading the repository treats those apps as GitHub. The
 * community index and a Codeberg URL keep the real host, and that host has to
 * win or the next push writes the GitHub default again.
 *
 * An explicit Codeberg or GitLab draft is left alone when the index only has a
 * bare `owner/repo`.
 */
export function reconcileDraftHosts(draft: DraftEntry[], bundles: { repo: string }[]): DraftEntry[] {
  const hosts = new Map<string, Host>()
  for (const bundle of bundles) {
    if (!bundle.repo) continue
    const key = cleanRepo(bundle.repo).toLowerCase()
    const host = hostFor(bundle.repo)
    const previous = hosts.get(key)
    if (!previous || previous === 'github') hosts.set(key, host)
  }
  let changed = false
  const next = draft.map((entry) => {
    if (!entry.sourceRepo) return entry
    const host = hosts.get(cleanRepo(entry.sourceRepo).toLowerCase())
    if (!host || host === entry.sourceHost) return entry
    if (entry.sourceHost !== 'github' && host === 'github') return entry
    changed = true
    return { ...entry, sourceHost: host }
  })
  return changed ? next : draft
}
