import { requestJson } from './http'

export interface GitlabAsset {
  name: string
  url: string
}

export interface GitlabRelease {
  name: string
  tag: string
  releasedAt: string | null
  assets: GitlabAsset[]
}

export interface GitlabListing {
  pageUrl: string
  releases: GitlabRelease[]
}

export async function loadGitlabReleases(id: string, fallbackPath: string | null, token: string | null): Promise<GitlabListing> {
  const headers: Record<string, string> = {}
  if (token) headers['PRIVATE-TOKEN'] = token
  const project = await requestJson<{ web_url?: string }>(`https://gitlab.com/api/v4/projects/${encodeURIComponent(id)}`, { headers })
  const pageUrl = project.web_url ? `${project.web_url}/-/releases` : releasePage(id, fallbackPath)
  const releases = await requestJson<
    { name?: string; tag_name?: string; released_at?: string; assets?: { links?: { name?: string; url?: string; direct_asset_url?: string }[] } }[]
  >(`https://gitlab.com/api/v4/projects/${encodeURIComponent(id)}/releases?per_page=5`, { headers })
  return {
    pageUrl,
    releases: releases.map((release) => ({
      name: release.name || release.tag_name || 'Release',
      tag: release.tag_name || '',
      releasedAt: release.released_at ?? null,
      assets: (release.assets?.links ?? [])
        .filter((link) => link.url || link.direct_asset_url)
        .map((link) => ({
          name: link.name || 'Asset',
          url: link.direct_asset_url || link.url || '',
        })),
    })),
  }
}

export function releasePage(id: string, path: string | null): string {
  if (path && path.includes('/')) return `https://gitlab.com/${path}/-/releases`
  return `https://gitlab.com/projects/${id}/-/releases`
}
