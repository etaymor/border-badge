/**
 * useTripsByCountry seeds from the cached ['trips'] list so CountryDetail's
 * first open of a country doesn't mount in a loading state (which drove the
 * RefreshControl to mount refreshing and offset the hero during the push).
 */
import React from 'react';
import { renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useTripsByCountry, type Trip } from '@hooks/useTrips';
import { api } from '@services/api';
import { createMockTrip } from '../utils/mockFactories';

jest.mock('@services/api', () => ({
  api: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

const mockGet = api.get as jest.Mock;

function makeWrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe('useTripsByCountry placeholder from trips list cache', () => {
  let client: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    // Network never resolves: anything the hook returns synchronously came from cache.
    mockGet.mockReturnValue(new Promise(() => {}));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    client.clear();
  });

  it('returns the cached list filtered by country with no loading state', () => {
    const jp1 = createMockTrip({ id: 'jp-1', country_code: 'JP' });
    const fr1 = createMockTrip({ id: 'fr-1', country_code: 'FR' });
    const jp2 = createMockTrip({ id: 'jp-2', country_code: 'JP' });
    client.setQueryData<Trip[]>(['trips'], [jp1, fr1, jp2]);

    const { result } = renderHook(() => useTripsByCountry('JP'), {
      wrapper: makeWrapper(client),
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.data?.map((t) => t.id)).toEqual(['jp-1', 'jp-2']);
    // Still fetches the authoritative per-country list in the background.
    expect(mockGet).toHaveBeenCalledWith('/trips?country_code=JP');
  });

  it('is loading as before when the trips list is not cached', () => {
    const { result } = renderHook(() => useTripsByCountry('JP'), {
      wrapper: makeWrapper(client),
    });

    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();
  });
});
