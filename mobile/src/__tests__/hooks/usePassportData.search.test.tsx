/**
 * Passport search must not re-sort the country list on every keystroke.
 *
 * The searchable list is already in name order once it has been sorted, so a
 * keystroke only needs to filter it. Previously both the visited and the
 * explore lists ran `.sort((a, b) => a.name.localeCompare(b.name))` over up to
 * 228 countries per keystroke.
 */

import { act, renderHook } from '@testing-library/react-native';

import { usePassportData } from '@hooks/usePassportData';
import * as useCountriesModule from '@hooks/useCountries';
import * as useUserCountriesModule from '@hooks/useUserCountries';
import * as useTripsModule from '@hooks/useTrips';
import * as useProfileModule from '@hooks/useProfile';
import { useAuthStore } from '@stores/authStore';
import type { Country } from '@hooks/useCountries';
import type { UserCountry } from '@hooks/useUserCountries';

// Deliberately NOT in name order, and with accented names so the order
// depends on localeCompare rather than code-point order.
const COUNTRIES: Country[] = [
  ['ZW', 'Zimbabwe'],
  ['AX', 'Åland Islands'],
  ['CI', "Côte d'Ivoire"],
  ['CW', 'Curaçao'],
  ['CA', 'Canada'],
  ['AR', 'Argentina'],
  ['CU', 'Cuba'],
  ['CO', 'Colombia'],
  ['CL', 'Chile'],
  ['CN', 'China'],
].map(
  ([code, name]) =>
    ({
      code,
      name,
      region: 'Americas',
      subregion: 'South America',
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

const USER_COUNTRIES = [uc('CW'), uc('CA'), uc('ZW'), uc('CL'), uc('CI')];

function mockHooks() {
  jest.spyOn(useCountriesModule, 'useCountries').mockReturnValue({
    data: COUNTRIES,
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useCountriesModule.useCountries>);
  jest.spyOn(useUserCountriesModule, 'useUserCountries').mockReturnValue({
    data: USER_COUNTRIES,
    isLoading: false,
  } as ReturnType<typeof useUserCountriesModule.useUserCountries>);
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

function byName(names: string[]): string[] {
  return [...names].sort((a, b) => a.localeCompare(b));
}

describe('usePassportData search', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    useAuthStore.setState({ isMigrating: false });
    mockHooks();
  });

  it('does not sort (localeCompare) on a search keystroke', () => {
    const { result } = renderHook(() => usePassportData());
    const localeCompare = jest.spyOn(String.prototype, 'localeCompare');

    act(() => {
      result.current.setSearchQuery('c');
    });
    act(() => {
      result.current.setSearchQuery('cu');
    });

    expect(localeCompare).not.toHaveBeenCalled();
  });

  it('keeps both sections in name order while filtering', () => {
    const { result } = renderHook(() => usePassportData());

    const visitedNames = result.current.displayItems.map((c) => c.name);
    const exploreNames = result.current.unvisitedCountries.map((c) => c.name);
    expect(visitedNames).toEqual(byName(visitedNames));
    expect(exploreNames).toEqual(byName(exploreNames));
    expect(visitedNames).toHaveLength(5);
    expect(exploreNames).toHaveLength(5);

    act(() => {
      result.current.setSearchQuery('c');
    });

    const filteredVisited = result.current.displayItems.map((c) => c.name);
    const filteredExplore = result.current.unvisitedCountries.map((c) => c.name);
    expect(filteredVisited).toEqual(['Canada', 'Chile', "Côte d'Ivoire", 'Curaçao']);
    expect(filteredExplore).toEqual(['China', 'Colombia', 'Cuba']);
    expect(result.current.searchQuery).toBe('c');
  });
});
