/**
 * useTrip(tripId, { placeholderFromList: true }) seeds TripDetail from a cached
 * trips list, so tapping a trip card doesn't push a full-screen spinner while
 * GET /trips/{id} is in flight. Without the opt-in (TripForm), it must not:
 * the edit form reads cover_image_url, which the list substitutes.
 */
import React from 'react';
import { renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useTrip, type Trip } from '@hooks/useTrips';
import { api } from '@services/api';
import { createMockTrip, createMockTripWithTags } from '../utils/mockFactories';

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

describe('useTrip placeholder from cached trips lists', () => {
  let client: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    // Network never resolves: anything returned synchronously came from cache.
    mockGet.mockReturnValue(new Promise(() => {}));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    client.clear();
  });

  it('seeds from the all-trips list with no loading state', () => {
    const target = createMockTrip({ id: 'trip-1', name: 'Kyoto' });
    client.setQueryData<Trip[]>(['trips'], [createMockTrip({ id: 'other' }), target]);

    const { result } = renderHook(() => useTrip('trip-1', { placeholderFromList: true }), {
      wrapper: makeWrapper(client),
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isPlaceholderData).toBe(true);
    expect(result.current.data?.name).toBe('Kyoto');
    expect(mockGet).toHaveBeenCalledWith('/trips/trip-1');
  });

  it('seeds from a per-country list (CountryDetail -> TripDetail)', () => {
    client.setQueryData<Trip[]>(
      ['trips', { countryId: 'JP' }],
      [createMockTrip({ id: 'trip-1', name: 'Osaka' })]
    );
    // A cached single trip and the system trip share the ['trips'] prefix and
    // are not arrays; they must be skipped, not crash the lookup.
    client.setQueryData(['trips', 'other-id'], createMockTripWithTags({ id: 'other-id' }));
    client.setQueryData(['trips', 'uncategorized'], { id: 'sys', entry_count: 0 });

    const { result } = renderHook(() => useTrip('trip-1', { placeholderFromList: true }), {
      wrapper: makeWrapper(client),
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.data?.name).toBe('Osaka');
  });

  it('does not seed without the opt-in (TripForm edits the raw cover)', () => {
    client.setQueryData<Trip[]>(
      ['trips'],
      [createMockTrip({ id: 'trip-1', cover_image_url: 'https://x/fallback.jpg' })]
    );

    const { result } = renderHook(() => useTrip('trip-1'), {
      wrapper: makeWrapper(client),
    });

    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();
  });

  it('is loading as before when no list holds the trip', () => {
    client.setQueryData<Trip[]>(['trips'], [createMockTrip({ id: 'other' })]);

    const { result } = renderHook(() => useTrip('trip-1', { placeholderFromList: true }), {
      wrapper: makeWrapper(client),
    });

    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();
  });
});
