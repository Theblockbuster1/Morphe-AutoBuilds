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
