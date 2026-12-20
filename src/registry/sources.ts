import type { PatchSource, SourceKind } from './schema';

/**
 * Where patch data comes from, and how to turn a user-typed string into
 * something fetchable.
 *
 * Two first-party indexes ship by default:
 *
 *   official   MorpheApp/morphe-patches patches-list.json  — 166 patches,
 *              but only for YouTube, YouTube Music and Reddit. Authoritative
 *              and machine-generated.
 *   community  morphe-patches.software/data/bundles.json   — 222 third-party
 *              bundles covering 1000+ packages. A crawl, so it is messy, but it
 *              is the only place most apps appear.
 *
 * Everything else is user-added. Both matter: without the official list you miss
 * versionCodes and signing certificates, and without the community list you miss
 * almost every app.
 */

export const OFFICIAL_INDEX_URL =
  'https://raw.githubusercontent.com/MorpheApp/morphe-patches/main/patches-list.json';

export const COMMUNITY_INDEX_URL = 'https://morphe-patches.software/data/bundles.json';

export const OFFICIAL_REPO = 'MorpheApp/morphe-patches';

/** Morphe Manager's own landing page for a repository deep link. */
export function addSourceDeepLink(repo: string): string {
  const host = repositoryHost(repo);
  const path = repo
    .trim()
    .replace(/^https?:\/\/(www\.)?(github\.com|gitlab\.com|codeberg\.org)\//i, '')
    .replace(/^(?:github\.com|gitlab\.com|codeberg\.org)\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  return `https://morphe.software/add-source?${host}=${encodeURIComponent(path)}`;
}

const HOST_ORIGIN: Record<'codeberg' | 'gitlab', string> = {
  codeberg: 'https://codeberg.org',
  gitlab: 'https://gitlab.com',
};

/**
 * Keep the host on a repository that is not GitHub.
 *
 * The community index stores `owner/repo` plus a separate `source` of
 * `github`, `gitlab` or `codeberg`. AutoBuilds tells those apart only by the
 * string it is given, so a Codeberg or GitLab repository has to carry its URL.
 */
export function canonicalRepo(host: string | null | undefined, repo: string): string {
  const clean = repo.trim().replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  if (!clean || /^https?:\/\//i.test(clean)) return clean;
  const origin = HOST_ORIGIN[repositoryHost(host ?? '') as 'codeberg' | 'gitlab'];
  if (!origin) return clean;
  const bare = origin.slice('https://'.length);
  if (clean.toLowerCase().startsWith(`${bare}/`)) return `https://${clean}`;
  return `${origin}/${clean}`;
}

/** True when two inputs name the same repository on the same host. */
export function sameRepository(a: string, b: string): boolean {
  return repositoryKey(a) === repositoryKey(b);
}

function repositoryHost(repo: string): 'github' | 'codeberg' | 'gitlab' {
  const lower = repo.trim().toLowerCase();
  if (/(?:^|\/\/|@)(?:www\.)?codeberg\.org\//.test(lower) || lower === 'codeberg') return 'codeberg';
  if (/(?:^|\/\/|@)(?:www\.)?gitlab\.com\//.test(lower) || lower === 'gitlab') return 'gitlab';
  return 'github';
}

function repositoryKey(repo: string): string {
  const path = repo
    .trim()
    .replace(/^https?:\/\/(www\.)?(github\.com|gitlab\.com|codeberg\.org)\//i, '')
    .replace(/^(?:github\.com|gitlab\.com|codeberg\.org)\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  return `${repositoryHost(repo)}:${path}`;
}

export function defaultSources(now = Date.now()): PatchSource[] {
  return [
    {
      id: 'official',
      kind: 'official',
      name: 'Morphe (official)',
      repo: OFFICIAL_REPO,
      indexUrl: OFFICIAL_INDEX_URL,
      enabled: true,
      addedAt: now,
      lastSyncAt: null,
      lastSyncError: null,
      version: null,
      bundleCount: 0,
      patchCount: 0,
      uid: 1,
    },
    {
      id: 'community',
      kind: 'community',
      name: 'Community index',
      repo: null,
      indexUrl: COMMUNITY_INDEX_URL,
      enabled: true,
      addedAt: now,
      lastSyncAt: null,
      lastSyncError: null,
      version: null,
      bundleCount: 0,
      patchCount: 0,
      uid: 2,
    },
  ];
}

export interface ResolvedInput {
  kind: SourceKind;
  /** "owner/repo" for a repository, or the normalised index URL. */
  repo: string | null;
  /** Candidate URLs to try, in order. First success wins. */
  candidates: string[];
  displayName: string;
  error?: string;
}

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;

/** True for a bare `owner/repo`, which does not name GitHub, GitLab, or Codeberg. */
export function isBareRepo(input: string): boolean {
  return REPO_PATTERN.test(input.trim());
}

/**
 * Hosts to try after GitHub misses a bare `owner/repo`.
 *
 * Morphe Manager treats that form as GitHub. Patch authors also publish the
 * same path on Codeberg or GitLab, and those repositories 404 on GitHub, so a
 * miss has to keep looking instead of giving up.
 */
export function bareRepoFallbacks(input: string): ResolvedInput[] {
  const raw = input.trim();
  if (!isBareRepo(raw)) return [];
  return [resolveInput(`codeberg.org/${raw}`), resolveInput(`gitlab.com/${raw}`)];
}

/**
 * Accepts what Morphe Manager accepts, because a user who has a working source
 * in one app should not have to translate it for the other:
 *
 *   github.com/owner/repo            gitlab.com/owner/repo
 *   codeberg.org/owner/repo          owner/repo
 *   https://example.com/patches-bundle.json
 */
export function resolveInput(input: string): ResolvedInput {
  const raw = input.trim();
  if (!raw) {
    return { kind: 'custom', repo: null, candidates: [], displayName: '', error: 'Enter a repository or bundle URL.' };
  }

  const known = matchHostRepo(raw);

  // A direct link to an index or bundle manifest. A Codeberg, GitLab or GitHub
  // file still names its repository, so the auto-build source keeps that host.
  if (/^https?:\/\//i.test(raw) && /\.json(\?.*)?$/i.test(raw)) {
    const file = raw.split('/').pop()?.split('?')[0] ?? raw;
    return {
      kind: 'custom',
      repo: known ? canonicalRepo(known.host, known.repo) : null,
      candidates: [raw],
      displayName: known?.repo ?? file,
    };
  }

  if (known) return fromRepo(known.repo, known.host);

  if (/^https?:\/\//i.test(raw)) {
    return {
      kind: 'custom',
      repo: null,
      candidates: [],
      displayName: raw,
      error: 'Only GitHub, GitLab, or Codeberg repositories, or a direct .json URL, can be added.',
    };
  }

  if (REPO_PATTERN.test(raw)) return fromRepo(raw, 'github');

  return {
    kind: 'custom',
    repo: null,
    candidates: [],
    displayName: raw,
    error: 'Not a repository. Use "owner/repo", a GitHub, GitLab, or Codeberg URL, or a .json link.',
  };
}

function matchHostRepo(input: string): { host: 'github' | 'gitlab' | 'codeberg'; repo: string } | null {
  const codeberg = input.match(/(?:^|\/\/|@)(?:www\.)?codeberg\.org\/([\w.-]+\/[\w.-]+)/i);
  if (codeberg) return { host: 'codeberg', repo: codeberg[1].replace(/\.git$/i, '') };
  const gitlab = gitlabRepo(input);
  if (gitlab) return { host: 'gitlab', repo: gitlab };
  const github = input.match(/(?:^|\/\/|@)(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)/i);
  if (github) return { host: 'github', repo: github[1].replace(/\.git$/i, '') };
  return null;
}

/** GitLab projects can be `group/subgroup/repo`. The pages after `/-/` are not part of the name. */
function gitlabRepo(input: string): string | null {
  const match = input.match(/(?:^|\/\/|@)(?:www\.)?gitlab\.com\/([^?#]+)/i);
  if (!match) return null;
  const parts = match[1].replace(/\.git$/i, '').split('/').filter(Boolean);
  const stop = parts.findIndex((part) => part === '-' || part === 'raw');
  const repo = (stop === -1 ? parts : parts.slice(0, stop)).join('/');
  return repo.includes('/') ? repo : null;
}

function fromRepo(repo: string, host: 'github' | 'gitlab' | 'codeberg'): ResolvedInput {
  const clean = repo.replace(/\.git$/i, '');
  if (host === 'codeberg') {
    return {
      kind: 'custom',
      repo: canonicalRepo('codeberg', clean),
      candidates: [
        `https://codeberg.org/${clean}/raw/branch/main/patches-list.json`,
        `https://codeberg.org/${clean}/raw/branch/main/patches-bundle.json`,
        `https://codeberg.org/${clean}/raw/branch/master/patches-list.json`,
        `https://codeberg.org/${clean}/raw/branch/master/patches-bundle.json`,
        `https://codeberg.org/api/v1/repos/${clean}/releases/latest`,
      ],
      displayName: clean,
    };
  }
  if (host === 'gitlab') {
    return {
      kind: 'custom',
      repo: canonicalRepo('gitlab', clean),
      candidates: [
        `https://gitlab.com/${clean}/-/raw/main/patches-list.json`,
        `https://gitlab.com/${clean}/-/raw/main/patches-bundle.json`,
        `https://gitlab.com/${clean}/-/raw/master/patches-list.json`,
      ],
      displayName: clean,
    };
  }

  // Morphe's own patch generator writes patches-list.json at the repo root;
  // patches-bundle.json is the release manifest. Most repos have one, some have
  // both, and the branch is a coin flip, so try the four realistic combinations.
  return {
    kind: 'custom',
    repo: clean,
    candidates: [
      `https://raw.githubusercontent.com/${clean}/main/patches-list.json`,
      `https://raw.githubusercontent.com/${clean}/main/patches-bundle.json`,
      `https://raw.githubusercontent.com/${clean}/master/patches-list.json`,
      `https://raw.githubusercontent.com/${clean}/master/patches-bundle.json`,
      `https://api.github.com/repos/${clean}/releases/latest`,
    ],
    displayName: clean,
  };
}

export function newSourceId(repo: string | null, url: string): string {
  const basis = repo ?? url;
  return `custom:${basis.toLowerCase()}`;
}

export function makeCustomSource(resolved: ResolvedInput, url: string, now = Date.now()): PatchSource {
  return {
    id: newSourceId(resolved.repo, url),
    kind: resolved.kind,
    name: resolved.displayName,
    repo: resolved.repo,
    indexUrl: url,
    enabled: true,
    addedAt: now,
    lastSyncAt: null,
    lastSyncError: null,
    version: null,
    bundleCount: 0,
    patchCount: 0,
    uid: 0,
  };
}
