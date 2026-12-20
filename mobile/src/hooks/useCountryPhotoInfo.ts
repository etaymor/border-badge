import { useEffect, useState } from 'react';

import {
  getLastImportTime,
  getPhotoCountByCountry,
  getTripCandidateCountByCountry,
} from '@services/photoImport';

export interface CountryPhotoInfo {
  /** Whether this country has any cached photos */
  hasPhotos: boolean;
  /** Number of potential trip candidates for this country (0 when includeTripCount is false) */
  tripCount: number;
  /** Whether the query is still loading */
  isLoading: boolean;
  /**
   * Whether the values above reflect a completed load for the current
   * countryCode. False before the first load and on the render where the
   * country changes, so callers can avoid rendering the defaults and flipping.
   */
  isLoaded: boolean;
  /** Whether user has ever done a photo import */
  hasInitialImport: boolean;
}

export interface UseCountryPhotoInfoOptions {
  /**
   * Compute `tripCount` (a scan of this country's photo timestamps). Defaults
   * to true; callers that never read tripCount should pass false.
   */
  includeTripCount?: boolean;
}

/**
 * Hook to get photo availability info for a specific country.
 * Uses indexed SQLite queries - fast and safe to call frequently.
 */
export function useCountryPhotoInfo(
  countryCode: string | undefined,
  options?: UseCountryPhotoInfoOptions
): CountryPhotoInfo {
  const includeTripCount = options?.includeTripCount ?? true;
  const [hasPhotos, setHasPhotos] = useState(false);
  const [tripCount, setTripCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [hasInitialImport, setHasInitialImport] = useState(false);
  // The countryCode the current values were loaded for.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!countryCode) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    async function loadPhotoInfo() {
      setIsLoading(true);
      try {
        const [photoCount, trips, lastImport] = await Promise.all([
          getPhotoCountByCountry(countryCode!),
          includeTripCount ? getTripCandidateCountByCountry(countryCode!) : Promise.resolve(0),
          getLastImportTime(),
        ]);

        if (!cancelled) {
          setHasPhotos(photoCount > 0);
          setTripCount(trips);
          setHasInitialImport(lastImport !== null);
        }
      } catch (error) {
        // Keep the defaults (same final decision as before). catch-without-finally
        // keeps this hook compilable by the React Compiler.
        console.warn('useCountryPhotoInfo: failed to load photo info', error);
      }
      if (!cancelled) {
        setIsLoading(false);
        setLoadedFor(countryCode!);
      }
    }

    loadPhotoInfo();
    return () => {
      cancelled = true;
    };
  }, [countryCode, includeTripCount]);

  return {
    hasPhotos,
    tripCount,
    isLoading,
    isLoaded: !!countryCode && loadedFor === countryCode,
    hasInitialImport,
  };
}
