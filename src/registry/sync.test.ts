import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpCacheEntry } from './cache';
import type { HttpResponse } from './http';
import type { PatchSource, RegistrySnapshot } from './schema';

const httpGet = vi.hoisted(() => vi.fn());
const readHttpCache = vi.hoisted(() => vi.fn());
const writeHttpCache = vi.hoisted(() => vi.fn());
const writeSnapshot = vi.hoisted(() => vi.fn());

vi.mock('./http', async () => {
  const actual = await vi.importActual<typeof import('./http')>('./http');
  return { ...actual, httpGet };
});

vi.mock('./cache', () => ({
  readHttpCache,
  writeHttpCache,
  writeSnapshot,
}));

import { conditionalRevalidation, planNotModified, syncRegistry } from './sync';

const CODEBERG =
  'https://codeberg.org/hoodles/morphe-patches/raw/branch/main/patches-bundle.json';
const GITHUB = 'https://raw.githubusercontent.com/example/patches/main/patches-bundle.json';
const BODY = JSON.stringify({
  version: '1.47.1',
  description: 'patches',
  download_url: 'https://codeberg.org/hoodles/morphe-patches/releases/download/v1.47.1/patches.mpp',
});

function source(url: string): PatchSource {
  return {
    id: 'hoodles',
    kind: 'custom',
    name: 'hoodles/morphe-patches',
    repo: 'https://codeberg.org/hoodles/morphe-patches',
    indexUrl: url,
    enabled: true,
    addedAt: 0,
    lastSyncAt: 1,
    lastSyncError: 'Request timed out',
    version: null,
    bundleCount: 0,
    patchCount: 0,
    uid: 3,
  };
}

function http(status: number, body = '', headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    body,
    headers,
    notModified: status === 304,
    transport: 'native',
    durationMs: 12,
  };
}

describe('conditional revalidation', () => {
  it('skips Codeberg, where a conditional GET stalls or times out', () => {
    expect(conditionalRevalidation(CODEBERG)).toBe(false);
    expect(conditionalRevalidation('https://CODEBERG.org/owner/repo/raw/branch/main/patches-list.json')).toBe(
      false,
    );
    expect(conditionalRevalidation(GITHUB)).toBe(true);
  });

  it('keeps saved patches, otherwise reparses the cached body, otherwise fetches again', () => {
    expect(planNotModified(2, BODY)).toEqual({ action: 'keep' });
    expect(planNotModified(0, BODY)).toEqual({ action: 'parse', body: BODY });
    expect(planNotModified(0, '')).toEqual({ action: 'refetch' });
    expect(planNotModified(0, null)).toEqual({ action: 'refetch' });
  });
});

describe('syncing a Codeberg source', () => {
  beforeEach(() => {
    httpGet.mockReset();
    readHttpCache.mockReset();
    writeHttpCache.mockReset();
    writeSnapshot.mockReset();
    readHttpCache.mockResolvedValue(undefined);
    writeHttpCache.mockResolvedValue(undefined);
    writeSnapshot.mockResolvedValue(undefined);
  });

  it('does not send validators that make Codeberg stall', async () => {
    readHttpCache.mockResolvedValue(cache(CODEBERG));
    httpGet.mockResolvedValue(http(200, BODY, { etag: '"abc"', 'last-modified': 'Tue, 01 Dec 2026 02:05:04 GMT' }));

    const report = await syncRegistry({ sources: [source(CODEBERG)], previous: null });

    expect(httpGet).toHaveBeenCalledWith({ url: CODEBERG, etag: null, lastModified: null });
    expect(report.perSource[0]?.ok).toBe(true);
    expect(report.perSource[0]?.error).toBeNull();
    expect(report.warnings.join('\n')).not.toContain('HTTP 304');
  });

  it('still revalidates GitHub with the saved validators', async () => {
    const previous = await synced(GITHUB);
    readHttpCache.mockResolvedValue(cache(GITHUB));
    httpGet.mockClear();
    httpGet.mockResolvedValue(http(304));

    const report = await syncRegistry({ sources: [source(GITHUB)], previous });

    expect(httpGet).toHaveBeenCalledWith({
      url: GITHUB,
      etag: '"abc"',
      lastModified: 'Tue, 01 Dec 2026 02:05:04 GMT',
    });
    expect(report.perSource[0]?.ok).toBe(true);
    expect(report.perSource[0]?.error).toBeNull();
    expect(report.perSource[0]?.notModified).toBe(true);
    expect(report.snapshot.sources[0]?.lastSyncError).toBeNull();
  });

  it('reparses the saved body when a 304 arrives before any bundles were stored', async () => {
    readHttpCache.mockResolvedValue(cache(CODEBERG));
    httpGet.mockResolvedValue(http(304));

    const report = await syncRegistry({ sources: [source(CODEBERG)], previous: null });

    expect(report.perSource[0]?.ok).toBe(true);
    expect(report.perSource[0]?.error).toBeNull();
    expect(report.perSource[0]?.bundleCount).toBe(1);
    expect(report.warnings.join('\n')).not.toContain('HTTP 304');
  });

  it('fetches once more when a 304 has nothing saved, and never reports HTTP 304', async () => {
    httpGet.mockResolvedValueOnce(http(304)).mockResolvedValueOnce(http(304));

    const report = await syncRegistry({ sources: [source(CODEBERG)], previous: null });

    expect(httpGet).toHaveBeenNthCalledWith(1, { url: CODEBERG, etag: null, lastModified: null });
    expect(httpGet).toHaveBeenNthCalledWith(2, { url: CODEBERG });
    expect(report.perSource[0]?.ok).toBe(false);
    expect(report.perSource[0]?.error).toBe(
      'The server said this file has not changed, but there is no saved copy',
    );
    expect(report.warnings.join('\n')).not.toContain('HTTP 304');
  });

  it('keeps a successful sync successful when the refresh times out', async () => {
    const previous = await synced(CODEBERG);
    httpGet.mockReset();
    httpGet.mockRejectedValue(new Error('Request timed out'));

    const report = await syncRegistry({ sources: [source(CODEBERG)], previous });

    expect(report.perSource[0]?.ok).toBe(true);
    expect(report.perSource[0]?.error).toBeNull();
    expect(report.perSource[0]?.bundleCount).toBe(1);
    expect(report.snapshot.sources[0]?.lastSyncError).toBeNull();
  });

  it('reads the saved copy when a refresh times out before the snapshot has bundles', async () => {
    readHttpCache.mockResolvedValue(cache(CODEBERG));
    httpGet.mockRejectedValue(new Error('Request timed out'));

    const report = await syncRegistry({ sources: [source(CODEBERG)], previous: null });

    expect(report.perSource[0]?.ok).toBe(true);
    expect(report.perSource[0]?.error).toBeNull();
    expect(report.perSource[0]?.bundleCount).toBe(1);
  });

  it('reports a timeout when there is nothing saved to show', async () => {
    httpGet.mockRejectedValue(new Error('Request timed out'));

    const report = await syncRegistry({ sources: [source(CODEBERG)], previous: null });

    expect(report.perSource[0]?.ok).toBe(false);
    expect(report.perSource[0]?.error).toBe('Request timed out');
  });
});

function cache(url: string): HttpCacheEntry {
  return {
    url,
    etag: '"abc"',
    lastModified: 'Tue, 01 Dec 2026 02:05:04 GMT',
    fetchedAt: 1,
    status: 200,
    body: BODY,
  };
}

async function synced(url: string): Promise<RegistrySnapshot> {
  readHttpCache.mockResolvedValue(undefined);
  httpGet.mockResolvedValue(http(200, BODY));
  const report = await syncRegistry({ sources: [source(url)], previous: null });
  return report.snapshot;
}
