import { describe, expect, it } from 'vitest'
import {
  BUILTIN_GITLAB_CLIENT_ID,
  gitlabClientId,
  grantFromAccessToken,
  grantFromOauthBody,
  grantNeedsRefresh,
  parseStoredGrant,
  projectTokenExpiry,
  refreshRequestBody,
  serializeGrant,
} from './gitlab'

describe('gitlab sign-in', () => {
  it('uses the built-in application id unless one is saved', () => {
    expect(gitlabClientId(null)).toBe(BUILTIN_GITLAB_CLIENT_ID)
    expect(gitlabClientId('  ')).toBe(BUILTIN_GITLAB_CLIENT_ID)
    expect(gitlabClientId('custom-app')).toBe('custom-app')
  })

  it('keeps a raw stored token as a personal access token', () => {
    const grant = parseStoredGrant('glpat-legacy')
    expect(grant.kind).toBe('pat')
    expect(grant.accessToken).toBe('glpat-legacy')
    expect(grantNeedsRefresh(grant, Date.now())).toBe(false)
  })

  it('refreshes an oauth grant inside the skew window', () => {
    const now = 1_700_000_000_000
    const grant = grantFromOauthBody(
      { access_token: 'access', refresh_token: 'refresh', expires_in: 3600 },
      now,
      'app-id',
    )
    expect(grant.kind).toBe('oauth')
    expect(grantNeedsRefresh(grant, now)).toBe(false)
    expect(grantNeedsRefresh(grant, now + 3_300_000)).toBe(true)
    expect(parseStoredGrant(serializeGrant(grant))).toEqual(grant)
  })

  it('asks GitLab to refresh without a client secret', () => {
    expect(refreshRequestBody('app-id', 'refresh')).toEqual({
      client_id: 'app-id',
      grant_type: 'refresh_token',
      refresh_token: 'refresh',
    })
  })

  it('sets a project token expiry just under a year', () => {
    expect(projectTokenExpiry(new Date('2026-12-17T12:00:00Z'))).toBe('2027-12-16')
    expect(grantFromAccessToken('glpat-new').refreshToken).toBeNull()
  })
})
