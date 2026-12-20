/**
 * useCountryPhotoInfo must expose an explicit loaded flag so screens don't
 * render the pre-load default (hasInitialImport=false -> "Find via Photos")
 * and then flip once SQLite answers.
 */
import { act, renderHook } from '@testing-library/react-native';

import { useCountryPhotoInfo } from '@hooks/useCountryPhotoInfo';
import {
  getLastImportTime,
  getPhotoCountByCountry,
  getTripCandidateCountByCountry,
} from '@services/photoImport';

jest.mock('@services/photoImport', () => ({
  getLastImportTime: jest.fn(),
  getPhotoCountByCountry: jest.fn(),
  getTripCandidateCountByCountry: jest.fn(),
}));

describe('useCountryPhotoInfo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getPhotoCountByCountry as jest.Mock).mockResolvedValue(0);
    (getTripCandidateCountByCountry as jest.Mock).mockResolvedValue(0);
    (getLastImportTime as jest.Mock).mockResolvedValue(1700000000000);
  });

  it('reports isLoaded=false until the photo info has loaded for this country', async () => {
    const { result } = renderHook(() => useCountryPhotoInfo('JP'));

    expect(result.current.isLoaded).toBe(false);

    await act(async () => {});

    expect(result.current.isLoaded).toBe(true);
    expect(result.current.hasInitialImport).toBe(true);
    expect(result.current.hasPhotos).toBe(false);
  });

  it('is not loaded while the country code is still unknown', async () => {
    const { result, rerender } = renderHook(
      ({ code }: { code: string | undefined }) => useCountryPhotoInfo(code),
      { initialProps: { code: undefined as string | undefined } }
    );
    await act(async () => {});
    expect(result.current.isLoaded).toBe(false);

    // Country code arrives (e.g. trip loaded): must not report the stale/default
    // values as loaded on the render before the effect re-queries.
    rerender({ code: 'JP' });
    expect(result.current.isLoaded).toBe(false);

    await act(async () => {});
    expect(result.current.isLoaded).toBe(true);
  });
});

describe('useCountryPhotoInfo tripCount opt-out', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getPhotoCountByCountry as jest.Mock).mockResolvedValue(4);
    (getTripCandidateCountByCountry as jest.Mock).mockResolvedValue(2);
    (getLastImportTime as jest.Mock).mockResolvedValue(1700000000000);
  });

  it('computes tripCount by default (CountryDetail shows "N Trips Found")', async () => {
    const { result } = renderHook(() => useCountryPhotoInfo('JP'));
    await act(async () => {});

    expect(result.current.tripCount).toBe(2);
    expect(getTripCandidateCountByCountry).toHaveBeenCalledWith('JP');
  });

  it('skips the trip-count scan for callers that do not read it', async () => {
    const { result } = renderHook(() => useCountryPhotoInfo('JP', { includeTripCount: false }));
    await act(async () => {});

    expect(getTripCandidateCountByCountry).not.toHaveBeenCalled();
    expect(result.current.isLoaded).toBe(true);
    expect(result.current.hasPhotos).toBe(true);
    expect(result.current.tripCount).toBe(0);
  });
});
