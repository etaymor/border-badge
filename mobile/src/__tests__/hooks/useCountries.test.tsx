/**
 * useCountries / useCountriesByRegion loading behavior.
 *
 * Bugs:
 * - loadCountries always set isLoading=true, so invalidateCountriesCache()
 *   (useCountriesSync after a >24h-stale sync, and useFinishOnboarding) flashed
 *   every mounted consumer that already had data back to its loading state.
 * - useCountriesByRegion started isLoading=true and queried SQLite on every
 *   mount even though all countries already sit in the module cache, so
 *   ContinentCountryGridScreen slid in as "Loading countries..." then swapped.
 */

import { act, renderHook, waitFor } from '@testing-library/react-native';

import * as hooksModule from '@hooks/useCountries';
import type { Country } from '@services/countriesDb';

const COUNTRIES: Country[] = [
  { code: 'FR', name: 'France', region: 'Europe', subregion: 'Western Europe' },
  { code: 'JP', name: 'Japan', region: 'Asia', subregion: 'Eastern Asia' },
  { code: 'DE', name: 'Germany', region: 'Europe', subregion: 'Western Europe' },
] as Country[];

type CountriesModule = typeof hooksModule;
type CountriesDbMock = {
  getAllCountries: jest.Mock;
  getCountriesByRegion: jest.Mock;
};

/** Reset the module-level cache (no consumers are mounted between tests). */
function loadModules(): { hooks: CountriesModule; db: CountriesDbMock } {
  const db = jest.requireMock('@services/countriesDb') as CountriesDbMock;
  hooksModule.invalidateCountriesCache();
  db.getAllCountries.mockResolvedValue(COUNTRIES);
  db.getCountriesByRegion.mockImplementation(async (region: string) =>
    COUNTRIES.filter((c) => c.region === region)
  );
  return { hooks: hooksModule, db };
}

async function warmCache(hooks: CountriesModule) {
  const warm = renderHook(() => hooks.useCountries());
  await waitFor(() => expect(warm.result.current.data).toHaveLength(3));
  warm.unmount();
}

describe('useCountries', () => {
  it('does not flash isLoading for a consumer that already has data on cache invalidation', async () => {
    const { hooks } = loadModules();
    await warmCache(hooks);

    const loadingStates: boolean[] = [];
    const { result } = renderHook(() => {
      const value = hooks.useCountries();
      loadingStates.push(value.isLoading);
      return value;
    });
    expect(result.current.data).toHaveLength(3);
    expect(result.current.isLoading).toBe(false);

    await act(async () => {
      hooks.invalidateCountriesCache();
    });

    await waitFor(() => expect(result.current.data).toHaveLength(3));
    expect(loadingStates).not.toContain(true);
  });

  it('still reports loading on a cold cache with no data', async () => {
    const { hooks } = loadModules();
    const { result } = renderHook(() => hooks.useCountries());
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toHaveLength(3);
  });
});

describe('useCountriesByRegion', () => {
  it('returns region countries synchronously on first render when the cache is warm', async () => {
    const { hooks, db } = loadModules();
    await warmCache(hooks);
    db.getCountriesByRegion.mockClear();

    const { result } = renderHook(() => hooks.useCountriesByRegion('Europe'));

    expect(result.current.isLoading).toBe(false);
    expect(result.current.data.map((c) => c.code)).toEqual(['FR', 'DE']);
    expect(db.getCountriesByRegion).not.toHaveBeenCalled();
  });

  it('loads and filters by region on a cold cache', async () => {
    const { hooks } = loadModules();
    const { result } = renderHook(() => hooks.useCountriesByRegion('Asia'));
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data.map((c) => c.code)).toEqual(['JP']);
  });
});
