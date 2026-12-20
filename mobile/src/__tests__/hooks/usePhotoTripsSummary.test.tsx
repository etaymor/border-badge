/**
 * usePhotoTripsSummary feeds the Trips tab's photo callout (a count and three
 * thumbnails). It must not load every segment's photo-id blobs, and must not
 * cluster the whole photo cache, when the lightweight segment rows exist.
 */
import { act, renderHook } from '@testing-library/react-native';

import { usePhotoTripsSummary } from '@hooks/usePhotoTrips';
import {
  getAllCachedPhotos,
  getCachedPhotoCount,
  getLastImportTime,
  getTripSegmentSummary,
  getTripSegments,
  saveTripSegments,
  segmentTripsFromCache,
} from '@services/photoImport';

jest.mock('@services/photoImport', () => ({
  getAllCachedPhotos: jest.fn(),
  getCachedPhotoCount: jest.fn(),
  getLastImportTime: jest.fn(),
  getTripSegmentSummary: jest.fn(),
  getTripSegments: jest.fn(),
  saveTripSegments: jest.fn(),
  segmentTripsFromCache: jest.fn(),
}));

jest.mock('@hooks/useCountries', () => ({
  useCountries: () => ({ data: [] }),
}));

describe('usePhotoTripsSummary', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getLastImportTime as jest.Mock).mockResolvedValue(1700000000000);
    (getCachedPhotoCount as jest.Mock).mockResolvedValue(500);
    (saveTripSegments as jest.Mock).mockResolvedValue(undefined);
  });

  it('reads the summary row only when segments exist', async () => {
    (getTripSegmentSummary as jest.Mock).mockResolvedValue({
      tripCount: 12,
      previewUris: ['file://a.jpg', 'file://b.jpg'],
    });

    const { result } = renderHook(() => usePhotoTripsSummary());
    expect(result.current.isLoading).toBe(true);

    await act(async () => {});

    expect(result.current).toEqual(
      expect.objectContaining({
        tripCount: 12,
        previewUris: ['file://a.jpg', 'file://b.jpg'],
        hasInitialImport: true,
        isLoading: false,
      })
    );
    expect(getTripSegmentSummary).toHaveBeenCalledWith(3);
    expect(getTripSegments).not.toHaveBeenCalled();
    expect(getAllCachedPhotos).not.toHaveBeenCalled();
  });

  it('builds (and persists) segments once for a cache that predates them', async () => {
    (getTripSegmentSummary as jest.Mock).mockResolvedValue({ tripCount: 0, previewUris: [] });
    (getAllCachedPhotos as jest.Mock).mockResolvedValue([{ id: 'p1' }]);
    const start = new Date(2024, 0, 1);
    const end = new Date(2024, 0, 5);
    (segmentTripsFromCache as jest.Mock).mockReturnValue({
      candidates: [
        {
          id: 't1',
          countryCode: 'JP',
          dateRange: { start, end },
          photoIds: ['p1'],
          photoCount: 1,
          previewUris: ['file://p1.jpg'],
          previewAssetIds: ['p1'],
          locationClusterIds: ['c1'],
        },
      ],
    });

    const { result } = renderHook(() => usePhotoTripsSummary());
    await act(async () => {});

    expect(result.current.tripCount).toBe(1);
    expect(result.current.previewUris).toEqual(['file://p1.jpg']);
    expect(saveTripSegments).toHaveBeenCalledTimes(1);
  });

  it('reports no import when the watermark is unset', async () => {
    (getLastImportTime as jest.Mock).mockResolvedValue(null);
    (getCachedPhotoCount as jest.Mock).mockResolvedValue(0);
    (getTripSegmentSummary as jest.Mock).mockResolvedValue({ tripCount: 0, previewUris: [] });

    const { result } = renderHook(() => usePhotoTripsSummary());
    await act(async () => {});

    expect(result.current.hasInitialImport).toBe(false);
    expect(result.current.tripCount).toBe(0);
    expect(getAllCachedPhotos).not.toHaveBeenCalled();
  });
});
