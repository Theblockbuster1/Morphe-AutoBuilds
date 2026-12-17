import type { RegistryIndex } from '@/core/compatibility'
import type { BundleEntry, PatchEntry } from '@/registry/schema'

export interface PatchGroup {
  bundle: BundleEntry
  patches: PatchEntry[]
}

export function groupsFor(index: RegistryIndex | null, packageName: string): PatchGroup[] {
  if (!index) return []
  const map = new Map<string, PatchGroup>()
  for (const item of index.byPackage.get(packageName) ?? []) {
    let group = map.get(item.bundle.id)
    if (!group) {
      group = { bundle: item.bundle, patches: [] }
      map.set(item.bundle.id, group)
    }
    group.patches.push(item.patch)
  }
  return [...map.values()]
}
