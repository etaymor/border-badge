/**
 * useUpdateEntry cache behaviour.
 *
 * Updating an entry used to `invalidateQueries(['entries', tripId])`, which
 * refetches every active list under that prefix - for the infinite trip feed
 * that is every loaded page, sequentially - just to show one edited title.
 * The mutation response already carries the updated entry, so it is patched in
 * place in every cached list shape (flat array + infinite pages) without a
 * refetch. The PATCH response has no media_files, so cached media must survive.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { InfiniteData, QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { api } from '@services/api';
import {
  useEntries,
  useInfiniteEntries,
  useUpdateEntry,
  type EntriesPage,
  type EntryWithPlace,
} from '@hooks/useEntries';

const mockGet = api.get as jest.Mock;
const mockPatch = api.patch as jest.Mock;

function raw(id: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    trip_id: 'trip-1',
    type: 'food',
    title,
    date: null,
    created_at: '2026-01-01',
    place: null,
    media_files: [{ id: `m-${id}`, url: 'u', thumbnail_url: 't', status: 'uploaded' }],
    ...extra,
  };
}

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe('useUpdateEntry cache', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPatch.mockReset();
    mockGet.mockImplementation(async (url: string) => ({
      data: url.includes('offset=') ? [raw('e1', 'Old'), raw('e2', 'Other')] : [raw('e1', 'Old')],
    }));
  });

  it('patches the entry in cached lists without refetching them', async () => {
    const client = makeClient();
    const { result } = renderHook(
      () => ({
        flat: useEntries('trip-1'),
        infinite: useInfiniteEntries('trip-1'),
        update: useUpdateEntry(),
      }),
      { wrapper: wrapperFor(client) }
    );

    await waitFor(() => {
      expect(result.current.flat.isSuccess).toBe(true);
      expect(result.current.infinite.isSuccess).toBe(true);
    });
    const getsBefore = mockGet.mock.calls.length;

    // PATCH response: no media_files (backend returns [] for update)
    mockPatch.mockResolvedValue({ data: raw('e1', 'New', { media_files: [] }) });

    await act(async () => {
      await result.current.update.mutateAsync({ entryId: 'e1', data: { title: 'New' } });
    });
    // Let any invalidation-triggered refetch start
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });

    expect(mockGet.mock.calls.length).toBe(getsBefore);

    const flat = client.getQueryData<EntryWithPlace[]>(['entries', 'trip-1'])!;
    expect(flat[0].title).toBe('New');
    expect(flat[0].media_files).toHaveLength(1);

    const page = client.getQueryData<InfiniteData<EntriesPage>>([
      'entries',
      'trip-1',
      'infinite',
      undefined,
    ])!.pages[0].entries;
    expect(page.map((e) => e.title)).toEqual(['New', 'Other']);
    expect(page[0].media_files).toHaveLength(1);

    const detail = client.getQueryData<{ title: string; media_files?: unknown[] }>([
      'entries',
      'detail',
      'e1',
    ]);
    expect(detail?.title).toBe('New');
  });

  it('falls back to a refetch when the entry date (sort key) changes', async () => {
    const client = makeClient();
    const { result } = renderHook(
      () => ({ infinite: useInfiniteEntries('trip-1'), update: useUpdateEntry() }),
      { wrapper: wrapperFor(client) }
    );
    await waitFor(() => expect(result.current.infinite.isSuccess).toBe(true));
    const getsBefore = mockGet.mock.calls.length;

    mockPatch.mockResolvedValue({ data: raw('e1', 'Old', { date: '2026-05-01' }) });
    await act(async () => {
      await result.current.update.mutateAsync({
        entryId: 'e1',
        data: { entry_date: '2026-05-01' },
      });
    });

    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(getsBefore));
  });

  it('refreshes list media from the settled entry-media cache (photos added in edit mode)', async () => {
    const client = makeClient();
    const { result } = renderHook(
      () => ({ infinite: useInfiniteEntries('trip-1'), update: useUpdateEntry() }),
      { wrapper: wrapperFor(client) }
    );
    await waitFor(() => expect(result.current.infinite.isSuccess).toBe(true));
    client.setQueryData(
      ['media', 'entry', 'e1'],
      [
        { id: 'm-e1', url: 'u', thumbnail_url: 't', status: 'uploaded', file_path: 'a' },
        { id: 'm-new', url: 'u2', thumbnail_url: 't2', status: 'uploaded', file_path: 'b' },
        { id: 'm-pending', url: 'u3', thumbnail_url: null, status: 'processing', file_path: 'c' },
      ]
    );
    const getsBefore = mockGet.mock.calls.length;

    mockPatch.mockResolvedValue({ data: raw('e1', 'Old', { media_files: [] }) });
    await act(async () => {
      await result.current.update.mutateAsync({ entryId: 'e1', data: { notes: 'x' } });
    });

    // Read the cache directly: observer notifications are batched asynchronously.
    const cached = client.getQueryData<InfiniteData<EntriesPage>>([
      'entries',
      'trip-1',
      'infinite',
      undefined,
    ]);
    const entry = cached!.pages[0].entries[0];
    expect(entry.media_files?.map((m) => m.id)).toEqual(['m-e1', 'm-new']);
    expect(mockGet.mock.calls.length).toBe(getsBefore);
  });
});
