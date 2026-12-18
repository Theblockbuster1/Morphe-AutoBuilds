import { describe, expect, it } from 'vitest'
import {
  ACCESS_REFRESH_SKEW_MS,
  BUILTIN_GITHUB_CLIENT_ID,
  githubClientId,
  grantFromAccessToken,
  grantFromOauthBody,
  grantNeedsRefresh,
  isRepoNotFound,
  parseStoredGrant,
  refreshRequestBody,
  refreshTokenExpired,
  repositoryCatalogOpen,
  serializeGrant,
  visibleRepos,
  type RepoChoice,
} from './github'

const NOW = 1_700_000_000_000

describe('GitHub token grants', () => {
  it('uses the built-in client id unless one is pasted', () => {
    expect(githubClientId(null)).toBe(BUILTIN_GITHUB_CLIENT_ID)
    expect(githubClientId('  ')).toBe(BUILTIN_GITHUB_CLIENT_ID)
    expect(githubClientId('Ov23liCustom')).toBe('Ov23liCustom')
  })

  it('keeps a personal access token until the user replaces it', () => {
    const grant = grantFromAccessToken('ghp_static')
    expect(grant.refreshToken).toBeNull()
    expect(grantNeedsRefresh(grant, NOW + ACCESS_REFRESH_SKEW_MS)).toBe(false)
  })

  it('records expiry when GitHub returns a refresh token', () => {
    const grant = grantFromOauthBody(
      {
        access_token: 'gho_access',
        refresh_token: 'ghr_refresh',
        expires_in: 28_800,
        refresh_token_expires_in: 15_897_600,
      },
      NOW,
      'Iv1.client',
    )
    expect(grant.accessExpiresAt).toBe(NOW + 28_800_000)
    expect(grant.refreshExpiresAt).toBe(NOW + 15_897_600_000)
    expect(grant.clientId).toBe('Iv1.client')
    expect(grantNeedsRefresh(grant, NOW)).toBe(false)
    expect(grantNeedsRefresh(grant, grant.accessExpiresAt! - ACCESS_REFRESH_SKEW_MS)).toBe(true)
  })

  it('refreshes with the public client id and no client secret', () => {
    expect(refreshRequestBody('Iv1.client', 'ghr_refresh')).toEqual({
      client_id: 'Iv1.client',
      grant_type: 'refresh_token',
      refresh_token: 'ghr_refresh',
    })
  })

  it('round-trips a stored grant and still reads an older raw token', () => {
    const grant = grantFromOauthBody(
      { access_token: 'gho_access', refresh_token: 'ghr_refresh', expires_in: 100, refresh_token_expires_in: 200 },
      NOW,
      'Iv1.client',
    )
    expect(parseStoredGrant(serializeGrant(grant))).toEqual(grant)
    expect(parseStoredGrant('ghp_legacy')).toEqual(grantFromAccessToken('ghp_legacy'))
  })

  it('treats a spent refresh token as a new sign-in', () => {
    const grant = grantFromOauthBody(
      { access_token: 'gho_access', refresh_token: 'ghr_refresh', expires_in: 10, refresh_token_expires_in: 20 },
      NOW,
      'Iv1.client',
    )
    expect(refreshTokenExpired(grant, grant.refreshExpiresAt! - 1)).toBe(false)
    expect(refreshTokenExpired(grant, grant.refreshExpiresAt!)).toBe(true)
  })
})

const repo = (fullName: string): RepoChoice => ({
  fullName,
  isPrivate: false,
  defaultBranch: 'main',
  description: null,
})

describe('repository picker', () => {
  it('keeps every repository and puts Morphe names first', () => {
    const shown = visibleRepos(
      [repo('ada/notes'), repo('ada/Morphe-AutoBuilds'), repo('org/morphe-patches')],
      '',
    ).map((item) => item.fullName)
    expect(shown).toEqual(['ada/Morphe-AutoBuilds', 'org/morphe-patches', 'ada/notes'])
  })

  it('filters by the typed name without dropping other owners', () => {
    expect(visibleRepos([repo('ada/notes'), repo('ada/Morphe-AutoBuilds')], 'notes').map((item) => item.fullName)).toEqual([
      'ada/notes',
    ])
  })
})

describe('repository catalog', () => {
  it('stays closed when the chosen repository is open', () => {
    expect(repositoryCatalogOpen({ savedRepo: 'ada/Morphe-AutoBuilds', savedRepoFound: true, requested: false })).toBe(false)
  })

  it('opens when a repository has not been chosen', () => {
    expect(repositoryCatalogOpen({ savedRepo: null, savedRepoFound: false, requested: false })).toBe(true)
  })

  it('opens when the chosen repository was not found', () => {
    expect(repositoryCatalogOpen({ savedRepo: 'ada/missing', savedRepoFound: false, requested: false })).toBe(true)
  })

  it('opens when the user asks to choose a repository', () => {
    expect(repositoryCatalogOpen({ savedRepo: 'ada/Morphe-AutoBuilds', savedRepoFound: true, requested: true })).toBe(true)
  })

  it('treats a GitHub 404 as a missing repository', () => {
    expect(isRepoNotFound(new Error('404 Not Found'))).toBe(true)
    expect(isRepoNotFound(new Error('403 Must have admin rights'))).toBe(false)
  })
})
