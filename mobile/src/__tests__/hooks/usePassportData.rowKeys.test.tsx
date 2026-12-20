/**
 * Row-key stability for the passport FlatList.
 *
 * Row keys used to be derived from the row's country codes
 * (`stamps-US-FR`), so inserting or removing one country shifted every later
 * row's key. FlatList then remounted those rows and usePassportAnimations
 * treated them as new rows and replayed the entrance fade — on every add,
 * wishlist toggle and search keystroke. Keys must be positional so existing
 * rows keep their identity.
 */

import { renderHook } from '@testing-library/react-native';

import { usePassportData } from '@hooks/usePassportData';
import * as useCountriesModule from '@hooks/useCountries';
import * as useUserCountriesModule from '@hooks/useUserCountries';
import * as useTripsModule from '@hooks/useTrips';
import * as useProfileModule from '@hooks/useProfile';
import { useAuthStore } from '@stores/authStore';
import type { Country } from '@hooks/useCountries';
import type { UserCountry } from '@hooks/useUserCountries';

const COUNTRIES: Country[] = ['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG', 'HH'].map(
  (code, i) =>
    ({
      code,
      name: `Country ${String.fromCharCode(65 + i)}`,
      region: 'Europe',
      subregion: 'Western Europe',
      recognition: 'un_member',
    }) as Country
);

function uc(code: string, status: 'visited' | 'wishlist' = 'visited'): UserCountry {
  return {
    id: `uc-${code}`,
    user_id: 'u1',
    country_code: code,
    status,
    created_at: '2024-01-01T00:00:00Z',
    added_during_onboarding: false,
  };
}

let currentUserCountries: UserCountry[] = [];

function mockHooks() {
  jest.spyOn(useCountriesModule, 'useCountries').mockReturnValue({
    data: COUNTRIES,
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useCountriesModule.useCountries>);
  jest.spyOn(useUserCountriesModule, 'useUserCountries').mockImplementation(
    () =>
      ({
        data: currentUserCountries,
        isLoading: false,
      }) as ReturnType<typeof useUserCountriesModule.useUserCountries>
  );
  jest.spyOn(useTripsModule, 'useTrips').mockReturnValue({
    data: [],
    isLoading: false,
  } as unknown as ReturnType<typeof useTripsModule.useTrips>);
  jest.spyOn(useProfileModule, 'useProfile').mockReturnValue({
    data: { tracking_preference: 'full_atlas' },
    isLoading: false,
  } as unknown as ReturnType<typeof useProfileModule.useProfile>);
  jest.spyOn(useUserCountriesModule, 'useAddUserCountry').mockReturnValue({
    mutate: jest.fn(),
  } as unknown as ReturnType<typeof useUserCountriesModule.useAddUserCountry>);
  jest.spyOn(useUserCountriesModule, 'useRemoveUserCountry').mockReturnValue({
    mutate: jest.fn(),
  } as unknown as ReturnType<typeof useUserCountriesModule.useRemoveUserCountry>);
}

function rowKeys(items: ReturnType<typeof usePassportData>['flatListData'], type: string) {
  return items.filter((i) => i.type === type).map((i) => i.key);
}

describe('usePassportData row keys', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    useAuthStore.setState({ isMigrating: false });
    mockHooks();
  });

  it('keeps existing stamp-row keys stable when a country is inserted before them', () => {
    // Visited: B, C, D, E -> rows [B,C] [D,E]
    currentUserCountries = ['BB', 'CC', 'DD', 'EE'].map((c) => uc(c));
    const { result, rerender } = renderHook(() => usePassportData());
    const before = rowKeys(result.current.flatListData, 'stamp-row');
    expect(before).toHaveLength(2);

    // Add A (sorts first) -> rows [A,B] [C,D] [E]
    currentUserCountries = ['AA', 'BB', 'CC', 'DD', 'EE'].map((c) => uc(c));
    rerender({});
    const after = rowKeys(result.current.flatListData, 'stamp-row');
    expect(after).toHaveLength(3);

    // Rows that were on screen keep their identity; only the new trailing row is new
    expect(after.slice(0, before.length)).toEqual(before);
  });

  it('keeps existing explore-row keys stable when a country leaves the explore list', () => {
    currentUserCountries = [];
    const { result, rerender } = renderHook(() => usePassportData());
    const before = rowKeys(result.current.flatListData, 'unvisited-row');

    // Marking A visited removes it from Explore, shifting every later country
    currentUserCountries = [uc('AA')];
    rerender({});
    const after = rowKeys(result.current.flatListData, 'unvisited-row');

    expect(after.length).toBeGreaterThan(0);
    expect(after).toEqual(before.slice(0, after.length));
  });

  it('never produces duplicate keys across sections', () => {
    currentUserCountries = ['AA', 'BB', 'CC'].map((c) => uc(c));
    const { result } = renderHook(() => usePassportData());
    const keys = result.current.flatListData.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
