import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Analytics } from '@services/analytics';
import { CONTINENT_TOTALS, getCountryRarity } from '@constants/countryRarity';
import { ALL_REGIONS, RECOGNITION_GROUPS } from '@constants/regions';
import {
  isCountryAllowedByPreference,
  getCountryCountForPreference,
  getAllowedRecognitionGroupsForPreference,
} from '@constants/trackingPreferences';
import { useCountries } from '@hooks/useCountries';
import { useProfile } from '@hooks/useProfile';
import { useTrips } from '@hooks/useTrips';
import { useAddUserCountry, useRemoveUserCountry, useUserCountries } from '@hooks/useUserCountries';
import { getTravelStatus as getTravelTier } from '@utils/travelTier';
import { useAuthStore } from '@stores/authStore';
import {
  DEFAULT_FILTERS,
  hasActiveFilters,
  countActiveFilters,
  type ExploreFilters,
} from '../types/filters';
import type { OnboardingShareContext } from '@components/share';
import type {
  CountryDisplayItem,
  UnvisitedCountry,
  ListItem,
  PassportStats,
} from '../screens/passport/passportTypes';

export function usePassportData() {
  const { data: userCountries, isLoading: loadingUserCountries } = useUserCountries();
  const { data: countries, isLoading: loadingCountries } = useCountries();
  const { data: trips, isLoading: loadingTrips } = useTrips();
  const { data: profile, isLoading: loadingProfile } = useProfile();
  const isMigrating = useAuthStore((s) => s.isMigrating);
  const addUserCountry = useAddUserCountry();
  const removeUserCountry = useRemoveUserCountry();

  const [searchQuery, setSearchQuery] = useState('');
  // The TextInput is controlled by `searchQuery`, so it updates on every
  // keystroke. The list derivation below reads the deferred copy instead, so
  // React can render the keystroke first and re-filter in a lower-priority pass
  // (an older pass is abandoned when the next keystroke arrives).
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [filters, setFilters] = useState<ExploreFilters>(DEFAULT_FILTERS);
  const [filterSheetVisible, setFilterSheetVisible] = useState(false);

  const trackingPreference = profile?.tracking_preference ?? 'full_atlas';

  // Consider loading if any query is still loading OR if essential data isn't available yet
  // This prevents showing empty state flash before data loads
  // CRITICAL: Check both loading flags AND actual data availability
  // After onboarding, userCountries may be set but countries SQLite may still be loading
  const isLoading =
    loadingUserCountries ||
    loadingCountries ||
    loadingTrips ||
    loadingProfile ||
    userCountries === undefined ||
    (isMigrating && (!userCountries || userCountries.length === 0)); // hold skeleton during migration when data not ready

  // Track passport view only when visited count changes
  const lastTrackedCountRef = useRef<number | null>(null);
  useEffect(() => {
    if (!loadingUserCountries && userCountries) {
      const visitedCount = userCountries.filter((uc) => uc.status === 'visited').length;
      if (lastTrackedCountRef.current !== visitedCount) {
        lastTrackedCountRef.current = visitedCount;
        Analytics.viewPassport(visitedCount);
      }
    }
  }, [loadingUserCountries, userCountries]);

  // Sync recognitionGroups filter when tracking preference changes
  useEffect(() => {
    if (filters.recognitionGroups.length === 0) return;

    const allowedGroups = getAllowedRecognitionGroupsForPreference(trackingPreference);
    const validGroups = filters.recognitionGroups.filter((group) => allowedGroups.has(group));

    if (validGroups.length !== filters.recognitionGroups.length) {
      setFilters((prev) => ({
        ...prev,
        recognitionGroups: validGroups,
      }));
    }
  }, [trackingPreference, filters.recognitionGroups]);

  // Compute visited and wishlist countries
  // Memoize based on country codes to avoid recalculation when transitioning from fallback to real data
  const visitedCountryCodes = useMemo(() => {
    if (!userCountries) return '';
    return userCountries
      .filter((uc) => uc.status === 'visited')
      .map((uc) => uc.country_code)
      .sort()
      .join(',');
  }, [userCountries]);

  const wishlistCountryCodes = useMemo(() => {
    if (!userCountries) return '';
    return userCountries
      .filter((uc) => uc.status === 'wishlist')
      .map((uc) => uc.country_code)
      .sort()
      .join(',');
  }, [userCountries]);

  const { visitedCountries, wishlistCountries } = useMemo(() => {
    if (!userCountries) return { visitedCountries: [], wishlistCountries: [] };
    return {
      visitedCountries: userCountries.filter((uc) => uc.status === 'visited'),
      wishlistCountries: userCountries.filter((uc) => uc.status === 'wishlist'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Intentionally depend on code strings for stable memoization
  }, [userCountries, visitedCountryCodes, wishlistCountryCodes]);

  // Pre-compute visited, wishlist, and trip code sets
  const { visitedCodes, wishlistCodes, countriesWithTrips } = useMemo(() => {
    return {
      visitedCodes: new Set(visitedCountries.map((uc) => uc.country_code)),
      wishlistCodes: new Set(wishlistCountries.map((uc) => uc.country_code)),
      countriesWithTrips: new Set(trips?.map((t) => t.country_code) ?? []),
    };
  }, [visitedCountries, wishlistCountries, trips]);

  // Pre-compute searchable country data filtered by tracking preference, sorted
  // by name ONCE here. Everything downstream only filters (which preserves
  // order), so neither a search keystroke nor a filter change re-sorts.
  const searchableCountries = useMemo(() => {
    if (!countries) return [];
    return countries
      .filter((c) => isCountryAllowedByPreference(c.recognition, trackingPreference))
      .map((c) => ({
        ...c,
        searchName: c.name.toLowerCase(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [countries, trackingPreference]);

  // Apply explore filters to countries
  const filteredCountries = useMemo(() => {
    if (!searchableCountries.length) return [];

    let filtered = searchableCountries;

    if (filters.status.length > 0) {
      filtered = filtered.filter((country) => {
        const isVisited = visitedCodes.has(country.code);
        const isWishlisted = wishlistCodes.has(country.code);
        const isNotVisited = !isVisited && !isWishlisted;
        const hasTrips = countriesWithTrips.has(country.code);

        return (
          (filters.status.includes('visited') && isVisited) ||
          (filters.status.includes('dream') && isWishlisted) ||
          (filters.status.includes('not_visited') && isNotVisited) ||
          (filters.status.includes('has_trips') && hasTrips)
        );
      });
    }

    if (filters.continents.length > 0) {
      filtered = filtered.filter((country) => filters.continents.includes(country.region));
    }

    if (filters.subregions.length > 0) {
      filtered = filtered.filter(
        (country) => country.subregion && filters.subregions.includes(country.subregion)
      );
    }

    if (filters.recognitionGroups.length > 0) {
      const allowedRecognitions = filters.recognitionGroups.flatMap(
        (group) => RECOGNITION_GROUPS[group]
      );
      filtered = filtered.filter(
        (country) =>
          country.recognition &&
          allowedRecognitions.includes(country.recognition as (typeof allowedRecognitions)[number])
      );
    }

    return filtered;
  }, [searchableCountries, filters, visitedCodes, wishlistCodes, countriesWithTrips]);

  // Combine visited countries with country metadata for display
  const displayItems = useMemo((): CountryDisplayItem[] => {
    if (!visitedCountries.length || !filteredCountries.length) return [];

    const query = deferredSearchQuery.toLowerCase().trim();

    // filteredCountries is already in name order
    return filteredCountries
      .filter((c) => visitedCodes.has(c.code) && (!query || c.searchName.includes(query)))
      .map((c) => ({
        code: c.code,
        name: c.name,
        region: c.region,
        status: 'visited' as const,
        hasTrips: countriesWithTrips.has(c.code),
      }));
  }, [visitedCountries, filteredCountries, deferredSearchQuery, countriesWithTrips, visitedCodes]);

  // Compute all stats
  const stats: PassportStats = useMemo(() => {
    // If countries haven't loaded yet, use visited/wishlist counts directly
    // This prevents 0s flash during migration when userCountries has data but countries is loading
    if (!countries || countries.length === 0) {
      const stampedCount = visitedCountries.length;
      const dreamsCount = wishlistCountries.length;
      const totalCountries = getCountryCountForPreference(trackingPreference);
      const worldPercentage =
        totalCountries > 0 ? Math.round((stampedCount / totalCountries) * 100) : 0;

      return {
        stampedCount,
        dreamsCount,
        totalCountries,
        worldPercentage,
        regionsCount: 0, // Unknown until countries load
        travelStatus: getTravelTier(stampedCount).status,
      };
    }

    // Build a code -> country map ONCE for O(1) lookups. Previously each
    // `visitedCountries.filter` / `wishlistCountries.filter` called
    // `countries.find(...)` per element — O(visited x countries) and
    // O(wishlist x countries). With 228 countries this is a measurable
    // per-render cost on the passport surface.
    const countryByCode = new Map(countries.map((c) => [c.code, c]));

    const allowedVisitedCountries = visitedCountries.filter((uc) => {
      const country = countryByCode.get(uc.country_code);
      return country && isCountryAllowedByPreference(country.recognition, trackingPreference);
    });
    const allowedWishlistCountries = wishlistCountries.filter((uc) => {
      const country = countryByCode.get(uc.country_code);
      return country && isCountryAllowedByPreference(country.recognition, trackingPreference);
    });

    const stampedCount = allowedVisitedCountries.length;
    const dreamsCount = allowedWishlistCountries.length;
    const totalCountries = getCountryCountForPreference(trackingPreference);
    const worldPercentage =
      totalCountries > 0 ? Math.round((stampedCount / totalCountries) * 100) : 0;

    // Unique regions among allowed visited countries. Derive directly from the
    // already-resolved country objects (O(1) map lookup) instead of a second
    // O(countries) filter pass.
    const uniqueRegions = new Set<string>();
    for (const uc of allowedVisitedCountries) {
      const country = countryByCode.get(uc.country_code);
      if (country) uniqueRegions.add(country.region);
    }
    const regionsCount = uniqueRegions.size;

    const travelStatus = getTravelTier(stampedCount).status;

    return {
      stampedCount,
      dreamsCount,
      totalCountries,
      worldPercentage,
      regionsCount,
      travelStatus,
    };
  }, [visitedCountries, wishlistCountries, countries, trackingPreference]);

  // Whether there is enough data to build a passport share context. Cheap
  // boolean derived from lengths — evaluated every render (used to decide
  // whether the share button appears), unlike the full context which is
  // expensive and only needed when the share overlay actually opens.
  const hasPassportShareContext = !!countries?.length && !!visitedCountries?.length;

  // Lazily build the share context for the passport share overlay. Previously
  // this ran on every render (continent grouping + rarity reduce over
  // ALL_REGIONS x visited). It's now a memoized getter invoked only when the
  // overlay is opened. The grouping is done in a single pass over the visited
  // countries (O(visited)) instead of a filter-per-region (O(regions x visited)).
  const getPassportShareContext = useCallback((): OnboardingShareContext | null => {
    if (!countries?.length || !visitedCountries?.length) return null;

    const visitedCodesArray = visitedCountries.map((uc) => uc.country_code);
    const visitedCountryData = countries.filter((c) => visitedCodes.has(c.code));

    const regions = [...new Set(visitedCountryData.map((c) => c.region))];
    const subregions = [
      ...new Set(visitedCountryData.map((c) => c.subregion).filter(Boolean)),
    ] as string[];

    // Group visited countries by region in one pass, preserving the first-seen
    // order within each region so the rarity reduce yields identical results.
    const visitedByRegion = new Map<string, typeof visitedCountryData>();
    for (const c of visitedCountryData) {
      const bucket = visitedByRegion.get(c.region);
      if (bucket) {
        bucket.push(c);
      } else {
        visitedByRegion.set(c.region, [c]);
      }
    }

    const continentStats = ALL_REGIONS.map((region) => {
      const visitedInRegion = visitedByRegion.get(region) ?? [];

      let rarestCountryCode: string | null = null;
      if (visitedInRegion.length > 0) {
        const rarest = visitedInRegion.reduce((best, c) =>
          getCountryRarity(c.code) > getCountryRarity(best.code) ? c : best
        );
        rarestCountryCode = rarest.code;
      }

      return {
        name: region,
        visitedCount: visitedInRegion.length,
        totalCount: CONTINENT_TOTALS[region] || 0,
        rarestCountryCode,
      };
    });

    return {
      visitedCountries: visitedCodesArray,
      totalCountries: visitedCodesArray.length,
      regions,
      regionCount: regions.length,
      subregions,
      subregionCount: subregions.length,
      travelTier: getTravelTier(visitedCodesArray.length),
      continentStats,
      motivationTags: profile?.travel_motives ?? [],
      personaTags: profile?.persona_tags ?? [],
      homeCountry: profile?.home_country_code ?? null,
    };
  }, [countries, visitedCountries, visitedCodes, profile]);

  // Compute unvisited countries for the Explore section
  const unvisitedCountries = useMemo((): UnvisitedCountry[] => {
    if (!filteredCountries.length) return [];

    const query = deferredSearchQuery.toLowerCase().trim();

    // filteredCountries is already in name order
    return filteredCountries
      .filter((c) => !visitedCodes.has(c.code) && (!query || c.searchName.includes(query)))
      .map((c) => ({
        code: c.code,
        name: c.name,
        region: c.region,
        isWishlisted: wishlistCodes.has(c.code),
        hasTrips: countriesWithTrips.has(c.code),
      }));
  }, [filteredCountries, visitedCodes, wishlistCodes, countriesWithTrips, deferredSearchQuery]);

  // Flatten data into single array with section markers
  const flatListData = useMemo((): ListItem[] => {
    const items: ListItem[] = [];

    if (displayItems.length > 0 || !deferredSearchQuery) {
      items.push({ type: 'section-header', title: "Where you've been", key: 'header-visited' });
    }

    // Only show empty state when we've confirmed data loaded and user truly has no countries
    // This prevents empty state flash during loading/transition
    if (
      !deferredSearchQuery &&
      displayItems.length === 0 &&
      stats.stampedCount === 0 &&
      userCountries !== undefined
    ) {
      items.push({ type: 'empty-state', key: 'empty-state' });
    }

    // Row keys are positional (section + row index), NOT derived from the row's
    // country codes. A content-derived key changes for every row after an
    // insert/delete, so FlatList remounts them and usePassportAnimations replays
    // their entrance fade — on every add, wishlist toggle and search keystroke.
    // Positional keys let existing rows re-render in place with new data.
    for (let i = 0; i < displayItems.length; i += 2) {
      const rowItems = displayItems.slice(i, i + 2);
      items.push({ type: 'stamp-row', data: rowItems, key: `stamps-row-${i / 2}` });
    }

    if (unvisitedCountries.length > 0) {
      items.push({ type: 'section-header', title: 'Explore the World', key: 'header-explore' });
      for (let i = 0; i < unvisitedCountries.length; i += 2) {
        const rowItems = unvisitedCountries.slice(i, i + 2);
        items.push({ type: 'unvisited-row', data: rowItems, key: `unvisited-row-${i / 2}` });
      }
    }

    return items;
  }, [displayItems, unvisitedCountries, deferredSearchQuery, stats.stampedCount, userCountries]);

  const activeFilterCount = countActiveFilters(filters);
  const filtersActive = hasActiveFilters(filters);

  return {
    // Loading state
    isLoading,
    // Data
    userCountries,
    countries,
    visitedCountries,
    wishlistCountries,
    // Computed data
    stats,
    hasPassportShareContext,
    getPassportShareContext,
    flatListData,
    displayItems,
    unvisitedCountries,
    // Filter state
    searchQuery,
    setSearchQuery,
    filters,
    setFilters,
    filterSheetVisible,
    setFilterSheetVisible,
    filtersActive,
    activeFilterCount,
    trackingPreference,
    // Mutations
    addUserCountry,
    removeUserCountry,
  };
}
