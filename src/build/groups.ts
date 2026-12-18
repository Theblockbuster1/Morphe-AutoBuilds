import type { RegistryIndex } from '@/core/compatibility'
import type { BundleEntry, PatchEntry } from '@/registry/schema'

export interface PatchGroup {
  bundle: BundleEntry
  /** Patches that name this package. */
  patches: PatchEntry[]
  /** Patches from the same bundle that apply to any app. */
  universal: PatchEntry[]
}

export function groupsFor(index: RegistryIndex | null, packageName: string): PatchGroup[] {
  if (!index) return []
  const map = new Map<string, PatchGroup>()
  for (const item of index.byPackage.get(packageName) ?? []) {
    let group = map.get(item.bundle.id)
    if (!group) {
      group = { bundle: item.bundle, patches: [], universal: [] }
      map.set(item.bundle.id, group)
    }
    group.patches.push(item.patch)
  }
  for (const item of index.universal) {
    const group = map.get(item.bundle.id)
    if (group) group.universal.push(item.patch)
  }
  return [...map.values()]
}

export type PatchListFilter = 'all' | 'on' | 'off' | 'changed' | 'unpushed'

export interface PatchListQuery {
  name: string
  description: string | null
  options: { key: string; title: string | null; description: string | null }[]
}

/** Search matches the name, the description, and option titles. A filter narrows that further. */
export function patchMatchesList(
  patch: PatchListQuery,
  query: string,
  filter: PatchListFilter,
  state: { included: boolean; changed: boolean; unpushed: boolean },
): boolean {
  const needle = query.trim().toLowerCase()
  if (needle) {
    const haystack = [patch.name, patch.description ?? '', ...patch.options.flatMap((option) => [option.key, option.title ?? '', option.description ?? ''])]
      .join('\n')
      .toLowerCase()
    if (!haystack.includes(needle)) return false
  }
  if (filter === 'on') return state.included
  if (filter === 'off') return !state.included
  if (filter === 'changed') return state.changed
  if (filter === 'unpushed') return state.unpushed
  return true
}

export function emptyPatchListMessage(query: string, filter: PatchListFilter): string {
  const trimmed = query.trim()
  if (trimmed && filter !== 'all') return `No patches match “${trimmed}” with this filter.`
  if (trimmed) return `No patches match “${trimmed}”.`
  if (filter === 'on') return 'No patches are switched on.'
  if (filter === 'off') return 'No patches are switched off.'
  if (filter === 'changed') return 'No patches are changed from the default.'
  if (filter === 'unpushed') return 'No unpushed patch changes.'
  return 'No patches from this source.'
}
