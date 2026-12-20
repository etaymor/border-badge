import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  getAllCountries,
  searchCountries as searchCountriesFromDb,
  getCountryByCode as getCountryByCodeFromDb,
  getCountriesByCodes as getCountriesByCodesFromDb,
  type Country,
} from '@services/countriesDb';

// Re-export Country type for convenience
export type { Country } from '@services/countriesDb';

// Module-level cache for countries data - avoids repeated SQLite reads
let countriesCache: Country[] | null = null;
let countriesCachePromise: Promise<Country[]> | null = null;
const countriesCacheListeners = new Set<() => void>();

/**
 * Get all countries with module-level caching.
 * Multiple concurrent calls will share the same promise.
 */
async function getCachedCountries(): Promise<Country[]> {
  if (countriesCache) {
    return countriesCache;
  }

  if (countriesCachePromise) {
    return countriesCachePromise;
  }

  countriesCachePromise = getAllCountries().then((countries) => {
    countriesCache = countries;
    countriesCachePromise = null;
    return countries;
  });

  return countriesCachePromise;
}

/**
 * Clear the countries cache (call after sync completes).
 */
export function invalidateCountriesCache(): void {
  countriesCache = null;
  countriesCachePromise = null;
  for (const listener of countriesCacheListeners) {
    listener();
  }
}

/**
 * Warm the module-level countries cache without notifying consumers.
 * Resolves immediately when the cache already holds countries; otherwise reads
 * SQLite once. Use this (not invalidateCountriesCache) when a screen about to
 * mount needs countries on its first frame: invalidation nulls the cache, which
 * makes a fresh mount start empty and forces every mounted consumer to reload.
 */
export async function preloadCountries(): Promise<void> {
  if (countriesCache && countriesCache.length > 0) return;
  const hadEmptyCache = countriesCache !== null;
  if (hadEmptyCache) {
    // An empty read (e.g. taken before the first sync landed) is not a warm cache.
    countriesCache = null;
  }
  try {
    const countries = await getCachedCountries();
    if (hadEmptyCache && countries.length > 0) {
      // Consumers mounted with the stale empty list need the real data.
      for (const listener of countriesCacheListeners) {
        listener();
      }
    }
  } catch {
    // Consumers surface their own load errors.
  }
}

/**
 * Hook to get all countries from local SQLite database.
 * Countries are synced on app launch via useCountriesSync().
 * Uses module-level caching to avoid repeated SQLite reads.
 */
export function useCountries() {
  const [data, setData] = useState<Country[]>(() => countriesCache ?? []);
  const [isLoading, setIsLoading] = useState(!countriesCache);
  const [error, setError] = useState<Error | null>(null);
  const isMountedRef = useRef(true);
  // Synced in an effect (React-Compiler-safe), read only inside loadCountries.
  const hasDataRef = useRef(data.length > 0);
  useEffect(() => {
    hasDataRef.current = data.length > 0;
  }, [data]);

  const loadCountries = useCallback(async () => {
    // Only a consumer with nothing to show enters the loading state. A reload
    // after invalidateCountriesCache() keeps showing the current list until the
    // fresh one lands, instead of flashing every consumer to a spinner.
    if (!hasDataRef.current) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const countries = await getCachedCountries();
      if (isMountedRef.current) {
        setData(countries);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err : new Error('Failed to load countries'));
      }
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const handleCacheInvalidated = () => {
      // Cache invalidation means underlying SQLite data changed; reload consumers.
      void loadCountries();
    };
    countriesCacheListeners.add(handleCacheInvalidated);

    // Safe to call even if multiple components mount simultaneously -
    // getCachedCountries() uses promise deduplication to prevent duplicate SQLite reads
    if (!countriesCache) {
      void loadCountries();
    }

    return () => {
      countriesCacheListeners.delete(handleCacheInvalidated);
      isMountedRef.current = false;
    };
  }, [loadCountries]);

  return { data, isLoading, error, refetch: loadCountries };
}

/**
 * Hook to get countries filtered by region.
 * Derived from the shared module cache (all countries, ordered by name - the
 * same order as the SQL region query), so when the cache is warm the region
 * list is available on the first render with no SQLite round trip and no
 * loading frame.
 */
export function useCountriesByRegion(region: string) {
  const { data: allCountries, isLoading: isLoadingAll, error } = useCountries();
  const data = useMemo(
    () => allCountries.filter((country) => country.region === region),
    [allCountries, region]
  );
  return { data, isLoading: isLoadingAll && data.length === 0, error };
}

/**
 * Hook to search countries by name or code from local SQLite database.
 * Returns max 10 results for autocomplete performance.
 */
export function useSearchCountries(query: string, limit: number = 10) {
  const [data, setData] = useState<Country[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    let isMounted = true;

    async function searchCountries() {
      if (!query || query.trim().length === 0) {
        if (isMounted) {
          setData([]);
          setIsLoading(false);
        }
        return;
      }

      setIsLoading(true);
      try {
        const countries = await searchCountriesFromDb(query, limit);
        if (isMounted) {
          setData(countries);
          setIsLoading(false);
        }
      } catch {
        if (isMounted) {
          setData([]);
          setIsLoading(false);
        }
      }
    }

    searchCountries();

    return () => {
      isMounted = false;
    };
  }, [query, limit]);

  return { data, isLoading };
}

/**
 * Hook to get a single country by code.
 * Useful for displaying selected country details.
 */
export function useCountryByCode(code: string | null | undefined) {
  const [data, setData] = useState<Country | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    let isMounted = true;

    async function loadCountry() {
      if (!code) {
        if (isMounted) {
          setData(null);
          setIsLoading(false);
        }
        return;
      }

      setIsLoading(true);
      try {
        const country = await getCountryByCodeFromDb(code);
        if (isMounted) {
          setData(country);
          setIsLoading(false);
        }
      } catch {
        if (isMounted) {
          setData(null);
          setIsLoading(false);
        }
      }
    }

    loadCountry();

    return () => {
      isMounted = false;
    };
  }, [code]);

  return { data, isLoading };
}

/**
 * Function to get countries by codes (non-hook version for callbacks).
 */
export async function getCountriesByCodes(codes: string[]): Promise<Country[]> {
  return getCountriesByCodesFromDb(codes);
}

/**
 * Function to search countries (non-hook version for direct calls).
 */
export async function searchCountriesAsync(query: string, limit: number = 10): Promise<Country[]> {
  return searchCountriesFromDb(query, limit);
}
