/**
 * performBackgroundPhotoSync -> tagging-pass gating.
 *
 * The opportunistic Vision tagging pass used to hang off the sync's `finally`,
 * so it was scheduled on EVERY foreground - including when the sync bailed
 * because photos aren't authorised or the user never imported (nothing cached
 * to tag) - and it started a few frames after foreground, competing with the
 * first screen transitions.
 *
 * Contract pinned here:
 * - no permission / no prior import / sync failed / another writer -> no pass;
 * - hourly-throttled (cache already fresh) or a completed sync -> pass, but
 *   only after TAGGING_PASS_DEFER_MS and once interactions settle.
 */
import { InteractionManager } from 'react-native';

const mockMaybeRunTaggingPass = jest.fn().mockResolvedValue(null);
const mockGetPermissionsAsync = jest.fn();
const mockExtract = jest.fn();

const mockGetLastImportTime = jest.fn();
const mockGetMetadata = jest.fn();
jest.mock('@services/photoImport/photoCacheDb', () => ({
  getLastImportTime: () => mockGetLastImportTime(),
  setLastImportTime: jest.fn().mockResolvedValue(undefined),
  cachePhotos: jest.fn().mockResolvedValue(undefined),
  getMetadata: (key: string) => mockGetMetadata(key),
  setMetadata: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@services/photoImport/photoLibrarySyncStatus', () => ({
  getLibraryFreshness: jest.fn(),
  recordSyncAttempt: jest.fn().mockResolvedValue(undefined),
  recordSyncError: jest.fn().mockResolvedValue(undefined),
  recordSyncSuccess: jest.fn().mockResolvedValue(undefined),
  LIBRARY_FRESHNESS_MS: 1000,
}));

import {
  _setBackgroundSyncDepsForTests,
  performBackgroundPhotoSync,
  TAGGING_PASS_DEFER_MS,
} from '@services/photoImport/photoBackgroundSync';

// Jest cannot follow the module's dynamic import()s; seed them via the seam.
_setBackgroundSyncDepsForTests({
  extractPhotosWithLocation: ((...args: unknown[]) => mockExtract(...args)) as never,
  photoToCachedPhoto: ((p: unknown) => p) as never,
  MediaLibrary: { getPermissionsAsync: () => mockGetPermissionsAsync() } as never,
  runTaggingPass: () => mockMaybeRunTaggingPass(),
});

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

async function runSyncAndSettle() {
  const result = await performBackgroundPhotoSync('US');
  await flush();
  jest.advanceTimersByTime(TAGGING_PASS_DEFER_MS + 1000);
  await flush();
  return result;
}

describe('performBackgroundPhotoSync tagging gate', () => {
  let runAfterSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    mockMaybeRunTaggingPass.mockClear();
    mockGetPermissionsAsync.mockResolvedValue({ status: 'granted' });
    mockGetLastImportTime.mockResolvedValue(1_700_000_000_000);
    mockGetMetadata.mockResolvedValue(null);
    mockExtract.mockResolvedValue([]);
    runAfterSpy = jest
      .spyOn(InteractionManager, 'runAfterInteractions')
      .mockImplementation((task?: unknown) => {
        if (typeof task === 'function') (task as () => void)();
        return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() } as never;
      });
  });

  afterEach(() => {
    runAfterSpy.mockRestore();
    jest.useRealTimers();
  });

  it('does not schedule a tagging pass when photos are not authorised', async () => {
    mockGetPermissionsAsync.mockResolvedValue({ status: 'denied' });
    expect(await runSyncAndSettle()).toBeNull();
    expect(mockMaybeRunTaggingPass).not.toHaveBeenCalled();
  });

  it('does not schedule a tagging pass when the user never imported (empty cache)', async () => {
    mockGetLastImportTime.mockResolvedValue(null);
    expect(await runSyncAndSettle()).toBeNull();
    expect(mockMaybeRunTaggingPass).not.toHaveBeenCalled();
  });

  it('does not schedule a tagging pass when the sync failed', async () => {
    mockExtract.mockRejectedValue(new Error('boom'));
    expect(await runSyncAndSettle()).toBeNull();
    expect(mockMaybeRunTaggingPass).not.toHaveBeenCalled();
  });

  it('still tags when the sync is hourly-throttled (cache already fresh)', async () => {
    mockGetMetadata.mockImplementation(async (key: string) =>
      key === 'last_background_sync_time' ? String(Date.now()) : null
    );
    expect(await runSyncAndSettle()).toBeNull();
    expect(mockExtract).not.toHaveBeenCalled();
    expect(mockMaybeRunTaggingPass).toHaveBeenCalledTimes(1);
  });

  it('defers the pass after a completed sync instead of starting it right away', async () => {
    const result = await performBackgroundPhotoSync('US');
    expect(result).toEqual({ newPhotos: 0 });
    await flush();
    // Not on the foreground burst: nothing yet.
    expect(mockMaybeRunTaggingPass).not.toHaveBeenCalled();

    jest.advanceTimersByTime(TAGGING_PASS_DEFER_MS - 1);
    await flush();
    expect(mockMaybeRunTaggingPass).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    await flush();
    expect(runAfterSpy).toHaveBeenCalled();
    expect(mockMaybeRunTaggingPass).toHaveBeenCalledTimes(1);
  });
});
