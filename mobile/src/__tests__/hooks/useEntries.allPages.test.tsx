/**
 * useEntries must return every entry of a trip.
 *
 * GET /trips/{id}/entries defaults to limit=50 (max 100). useEntries used to
 * make one bare request, so a trip with more than 50 entries silently lost the
 * rest on every screen built on it: the trip entry list, and both list
 * create/edit screens (entries past 50 could never be added to a list).
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { api } from '@services/api';
import { useEntries } from '@hooks/useEntries';

const mockGet = api.get as jest.Mock;

const BACKEND_DEFAULT_LIMIT = 50;
const BACKEND_MAX_LIMIT = 100;

function raw(n: number) {
  return {
    id: `e${n}`,
    trip_id: 'trip-1',
    type: 'food',
    title: `Entry ${n}`,
    date: null,
    created_at: '2026-01-01',
    place: null,
  };
}

/** Behaves like the real endpoint: limit/offset paging over `total` rows. */
function serveTrip(total: number) {
  const rows = Array.from({ length: total }, (_, i) => raw(i + 1));
  mockGet.mockImplementation(
    async (_url: string, config?: { params?: { limit?: number; offset?: number } }) => {
      const limit = Math.min(config?.params?.limit ?? BACKEND_DEFAULT_LIMIT, BACKEND_MAX_LIMIT);
      const offset = config?.params?.offset ?? 0;
      return { data: rows.slice(offset, offset + limit) };
    }
  );
}

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useEntries returns every entry', () => {
  beforeEach(() => mockGet.mockReset());

  it('returns all 130 entries of a trip larger than one backend page', async () => {
    serveTrip(130);
    const { result } = renderHook(() => useEntries('trip-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toHaveLength(130);
    expect(result.current.data?.[0].id).toBe('e1');
    expect(result.current.data?.[129].id).toBe('e130');
  });

  it('makes a single request for a small trip', async () => {
    serveTrip(7);
    const { result } = renderHook(() => useEntries('trip-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toHaveLength(7);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('stops after an exactly-full last page returns nothing more', async () => {
    serveTrip(200);
    const { result } = renderHook(() => useEntries('trip-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toHaveLength(200);
    expect(mockGet).toHaveBeenCalledTimes(3);
  });
});
