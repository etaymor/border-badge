/**
 * Focused tests for scan-step country naming from the countries reference.
 */

import { runScanPass } from '@services/photoImport/photoScanSteps';

import type { JobRunContext } from '@services/jobs/jobTypes';
import type { PhotoWithLocation } from '@services/photoImport';
import type { TripScanDetail } from '@stores/libraryJobStore';

jest.mock('@rapideditor/country-coder', () => ({
  iso1A2Code: jest.fn(() => 'CA'),
}));

jest.mock('@utils/countries', () => ({
  // Simulate Hermes without Intl.DisplayNames: fall back to the ISO code.
  getCountryName: jest.fn((code: string) => code),
}));

jest.mock('@services/countriesDb', () => ({
  getAllCountries: jest.fn(),
}));

jest.mock('@services/analytics', () => ({
  Analytics: {
    photoImportScanStarted: jest.fn(),
    photoImportScanCompleted: jest.fn(),
    photoImportScanFailed: jest.fn(),
    photoImportScanCancelled: jest.fn(),
  },
}));

jest.mock('@services/photoImport/photoTaggingService', () => ({
  maybeRunTaggingPass: jest.fn(),
}));

jest.mock('@services/photoImport/errors', () => {
  class HomeCountryNotSetError extends Error {
    constructor() {
      super('home country not set');
      this.name = 'HomeCountryNotSetError';
    }
  }
  class PermissionDeniedError extends Error {
    constructor(permissionType = 'mediaLibrary') {
      super(`${permissionType} permission denied`);
      this.name = 'PermissionDeniedError';
    }
  }
  return { HomeCountryNotSetError, PermissionDeniedError };
});

jest.mock('@services/photoImport/photoCacheDb', () => ({
  cachePhotos: jest.fn().mockResolvedValue(undefined),
  clearPhotoCache: jest.fn().mockResolvedValue(undefined),
  getAllCachedPhotos: jest.fn().mockResolvedValue([]),
  getLastImportTime: jest.fn().mockResolvedValue(null),
  saveTripSegments: jest.fn().mockResolvedValue(undefined),
  setLastImportTime: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@services/photoImport/photoCacheDbSuggestions', () => ({
  getAllSavedPhotoIds: jest.fn().mockResolvedValue(new Set()),
  getClusterSplitsForParents: jest.fn().mockResolvedValue(new Map()),
}));

jest.mock('@services/photoImport/photoClusteringCache', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  photoToCachedPhoto: jest.fn((photo: any, code: any) => ({
    id: photo.id,
    uri: photo.uri,
    filename: photo.filename,
    creationTime: photo.creationTime.getTime(),
    latitude: photo.location.latitude,
    longitude: photo.location.longitude,
    geohash: 'xn76urx',
    countryCode: code ?? null,
  })),
  segmentTripsFromCache: jest.fn().mockReturnValue({
    candidates: [
      {
        id: 'trip-1',
        countryCode: 'CA',
        dateRange: { start: new Date('2024-01-15'), end: new Date('2024-01-20') },
        photoIds: ['ca-1'],
        photoCount: 1,
        previewUris: ['file://ca-1.jpg'],
        previewAssetIds: ['ca-1'],
        locationClusterIds: ['c1'],
      },
    ],
    photoLookup: new Map(),
    clusterLookup: new Map([['c1', { id: 'c1' }]]),
    clusterDisplays: new Map(),
  }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rankTripSegmentPreviews: jest.fn(async (candidates: any) => candidates),
}));

jest.mock('@services/photoImport/photoClusteringDisplay', () => ({
  applyPersistedSplits: jest.fn((segmented: unknown) => segmented),
  applySavedPhotoFilter: jest.fn((data: unknown) => ({ data, autoDismissed: [] })),
}));

jest.mock('@services/photoImport/photoImportService', () => ({
  extractPhotosWithLocation: jest.fn(),
}));

const countriesDb = jest.requireMock('@services/countriesDb');
const importService = jest.requireMock('@services/photoImport/photoImportService');

function makeContext(detailEmits: TripScanDetail[]): JobRunContext {
  return {
    signal: new AbortController().signal,
    heartbeat: jest.fn(),
    emit: (_progress, detail) => {
      if (detail !== undefined) detailEmits.push(detail as TripScanDetail);
    },
    shouldYield: () => false,
    saveCheckpoint: jest.fn().mockResolvedValue(undefined),
  };
}

function makeCaPhoto(id: string): PhotoWithLocation {
  return {
    id,
    uri: `file://${id}.jpg`,
    filename: `${id}.jpg`,
    creationTime: new Date('2024-01-15T10:00:00Z'),
    location: { latitude: 45.5, longitude: -73.5 },
    width: 1000,
    height: 800,
  };
}

describe('runScanPass country naming', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    countriesDb.getAllCountries.mockResolvedValue([
      {
        code: 'CA',
        name: 'Canada',
        region: 'Americas',
        subregion: 'Northern America',
        recognition: null,
      },
    ]);
  });

  it('names preview rows from the countries reference (Canada for CA)', async () => {
    const batch = [makeCaPhoto('ca-1')];
    importService.extractPhotosWithLocation.mockImplementation(
      (
        _onProgress: unknown,
        _signal: unknown,
        _since: unknown,
        onBatch?: (photos: PhotoWithLocation[]) => void
      ) => {
        onBatch?.(batch);
        return Promise.resolve(batch);
      }
    );
    const detailEmits: TripScanDetail[] = [];

    await runScanPass(makeContext(detailEmits), { homeCountry: 'US' });

    const published = detailEmits.at(-1)!;
    expect(published.countryPreviews).toEqual([
      expect.objectContaining({ code: 'CA', name: 'Canada' }),
    ]);
  });
});

describe('runScanPass progress throttling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    countriesDb.getAllCountries.mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('publishes progress only when the phase or whole percent changes (or time passes), heartbeating otherwise', async () => {
    // Freeze the clock so only the percent/phase rule can let an emit through.
    jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const TOTAL = 10_000;
    importService.extractPhotosWithLocation.mockImplementation(
      (onProgress: (p: import('@services/photoImport/types').ScanProgress) => void) => {
        onProgress({ phase: 'counting', current: 0, total: TOTAL, percentage: 0 });
        // 200 batches of 50 = 10k photos: percent moves every 2 batches.
        for (let current = 50; current <= TOTAL; current += 50) {
          onProgress({
            phase: 'scanning',
            current,
            total: TOTAL,
            percentage: Math.round((current / TOTAL) * 100),
          });
        }
        onProgress({ phase: 'complete', current: TOTAL, total: TOTAL, percentage: 100 });
        return Promise.resolve([]);
      }
    );

    const progressEmits: Array<import('@services/photoImport/types').ScanProgress> = [];
    const ctx = makeContext([]);
    ctx.emit = (progress) => {
      if (progress) progressEmits.push(progress as never);
    };

    await runScanPass(ctx, { homeCountry: 'US' });

    // counting + one per distinct scanning percent (0..100 -> at most 101) + complete.
    expect(progressEmits.length).toBeLessThanOrEqual(103);
    expect(progressEmits.length).toBeGreaterThan(50);
    expect(progressEmits[0].phase).toBe('counting');
    expect(progressEmits.at(-1)).toEqual(
      expect.objectContaining({ phase: 'complete', percentage: 100 })
    );
    // Dropped ticks still keep the job alive for stuck detection.
    expect(ctx.heartbeat).toHaveBeenCalled();
  });

  it('lets a same-percent tick through once enough time has passed', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    importService.extractPhotosWithLocation.mockImplementation(
      (onProgress: (p: import('@services/photoImport/types').ScanProgress) => void) => {
        onProgress({ phase: 'scanning', current: 1, total: 1000, percentage: 0 });
        onProgress({ phase: 'scanning', current: 2, total: 1000, percentage: 0 });
        now += 1_000;
        onProgress({ phase: 'scanning', current: 3, total: 1000, percentage: 0 });
        return Promise.resolve([]);
      }
    );
    const progressEmits: number[] = [];
    const ctx = makeContext([]);
    ctx.emit = (progress) => {
      if (progress) progressEmits.push((progress as { current: number }).current);
    };

    await runScanPass(ctx, { homeCountry: 'US' });

    expect(progressEmits.slice(0, 2)).toEqual([1, 3]);
  });
});
