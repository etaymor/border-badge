/**
 * React Query hooks for entries API.
 */

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { Alert } from 'react-native';

import { api } from '@services/api';
import { Analytics } from '@services/analytics';
import { logger } from '@utils/logger';

// Entry type enum matching backend
export type EntryType = 'place' | 'food' | 'stay' | 'experience';

// Media file (for entries with media)
export interface MediaFile {
  id: string;
  url: string;
  thumbnail_url: string | null;
  status: 'processing' | 'uploaded' | 'failed';
}

// Place interface - frontend format with cleaner field names
export interface Place {
  id: string;
  entry_id: string;
  google_place_id: string | null;
  name: string;
  latitude: number | null;
  longitude: number | null;
  address: string | null;
  google_photo_url: string | null;
  /** ISO 2-letter country code from place detection (stored in extra_data) */
  country_code: string | null;
}

// Place create input (for creating entries with places)
export interface PlaceInput {
  google_place_id: string | null;
  name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  google_photo_url: string | null;
}

/**
 * Context recorded when an entry is created from the photo-import flow.
 *
 * Persisted into `place.extra_data.photo_import` so we can run offline evals
 * over historical data: which suggestion was system-ranked first, which the
 * user actually chose, how many alternatives they cycled through, whether
 * they overrode the system's top pick. Snake_case to match the JSONB shape
 * read by analytics tooling.
 */
export interface PhotoImportContext {
  cluster_id: string;
  /** Google Place ID of the system's top-ranked suggestion at scan time. */
  suggested_place_id: string | null;
  /**
   * 1-based rank of the place the user actually saved within the original
   * ranked list, or 0 if the user saved a manual search result that was
   * never in the suggestions array.
   */
  suggested_rank: number;
  /** How many alternatives the system offered for this cluster. */
  alternatives_count: number;
  /** How many distinct alternatives the user actually viewed. */
  alternatives_viewed: number;
  /** True when the saved place is not the system's top-ranked suggestion. */
  was_override: boolean;
  /** True when this suggestion was served from the SQLite cache, not a fresh API call. */
  was_from_cache: boolean;
}

// Entry metadata from social ingest
export interface EntryMetadata {
  source_type?: string;
  provider?: string;
  author_handle?: string;
  thumbnail_url?: string;
}

// Entry interface - frontend format with entry_type and entry_date
export interface Entry {
  id: string;
  trip_id: string;
  entry_type: EntryType;
  title: string;
  notes: string | null;
  link: string | null;
  entry_date: string | null; // ISO date string
  created_at: string;
  metadata: EntryMetadata | null;
}

// Entry with place and media
export interface EntryWithPlace extends Entry {
  place: Place | null;
  media_files?: MediaFile[];
}

// Input for creating an entry
export interface CreateEntryInput {
  trip_id: string;
  entry_type: EntryType;
  title: string;
  notes?: string;
  link?: string;
  entry_date?: string; // ISO date string
  place?: PlaceInput;
  pending_media_ids?: string[]; // Media uploaded before entry creation
  /**
   * Optional photo-import provenance. When present, gets merged into
   * place.extra_data.photo_import on the backend so we can later evaluate
   * suggestion quality against actual user choices.
   */
  photo_import?: PhotoImportContext;
}

// Input for updating an entry
export interface UpdateEntryInput {
  title?: string;
  entry_type?: EntryType;
  notes?: string;
  link?: string;
  entry_date?: string;
  place?: PlaceInput;
}

const ENTRIES_QUERY_KEY = ['entries'];

// Transform backend entry to frontend format
function transformEntry(entry: Record<string, unknown>): EntryWithPlace {
  const place = entry.place as Record<string, unknown> | null;
  const extraData = place?.extra_data as Record<string, unknown> | null;
  const metadata = entry.metadata as EntryMetadata | null;
  return {
    id: entry.id as string,
    trip_id: entry.trip_id as string,
    entry_type: (entry.type as EntryType) ?? 'place',
    title: entry.title as string,
    notes: (entry.notes as string) ?? null,
    link: (entry.link as string) ?? null,
    entry_date: (entry.date as string) ?? null,
    created_at: entry.created_at as string,
    metadata: metadata,
    place: place
      ? {
          id: place.id as string,
          entry_id: place.entry_id as string,
          google_place_id: (place.google_place_id as string) ?? null,
          name: (place.place_name as string) ?? '',
          latitude: (place.lat as number) ?? null,
          longitude: (place.lng as number) ?? null,
          address: (place.address as string) ?? null,
          google_photo_url: (extraData?.google_photo_url as string) ?? null,
          country_code: (extraData?.country_code as string) ?? null,
        }
      : null,
    media_files: entry.media_files as MediaFile[] | undefined,
  };
}

// Stale time for entries - 5 minutes (entries change only via mutations)
const ENTRIES_STALE_TIME = 1000 * 60 * 5;

// GET /trips/{id}/entries defaults to limit=50 and caps at 100, so the full
// list has to be paged through at the backend maximum.
const ENTRIES_FETCH_ALL_PAGE_SIZE = 100;

/**
 * Query options for a trip's (non-paginated) entry list. Exported so callers
 * that only need the list at a specific moment (e.g. the free-tier entry-count
 * gate at submit) can `queryClient.fetchQuery(entriesQueryOptions(id))` -
 * cache-first within staleTime - instead of subscribing on mount.
 */
export function entriesQueryOptions(tripId: string) {
  return {
    queryKey: [...ENTRIES_QUERY_KEY, tripId],
    queryFn: async (): Promise<EntryWithPlace[]> => {
      const rawEntries: Record<string, unknown>[] = [];
      for (let offset = 0; ; offset += ENTRIES_FETCH_ALL_PAGE_SIZE) {
        const response = await api.get(`/trips/${tripId}/entries`, {
          params: { limit: ENTRIES_FETCH_ALL_PAGE_SIZE, offset },
        });
        const page = response.data as Record<string, unknown>[];
        rawEntries.push(...page);
        if (page.length < ENTRIES_FETCH_ALL_PAGE_SIZE) break;
      }
      return rawEntries.map(transformEntry);
    },
    staleTime: ENTRIES_STALE_TIME,
    gcTime: 1000 * 60 * 30, // 30 minutes
  };
}

// Fetch all entries for a trip
export function useEntries(tripId: string) {
  return useQuery({
    ...entriesQueryOptions(tripId),
    enabled: !!tripId,
  });
}

// Page size for infinite scroll pagination
const ENTRIES_PAGE_SIZE = 20;

// Page structure for infinite queries
export interface EntriesPage {
  entries: EntryWithPlace[];
  nextOffset: number | null;
}

// Sort options for entries
export type EntriesSortOrder = 'date_asc' | 'created_at_desc';

// Fetch entries with infinite scroll pagination
export function useInfiniteEntries(tripId: string, options?: { sort?: EntriesSortOrder }) {
  return useInfiniteQuery({
    queryKey: [...ENTRIES_QUERY_KEY, tripId, 'infinite', options?.sort],
    queryFn: async ({ pageParam = 0 }): Promise<EntriesPage> => {
      const params = new URLSearchParams({
        limit: ENTRIES_PAGE_SIZE.toString(),
        offset: pageParam.toString(),
      });
      if (options?.sort) {
        params.append('sort', options.sort);
      }
      const response = await api.get(`/trips/${tripId}/entries?${params}`);
      const rawEntries = response.data as Record<string, unknown>[];
      const entries = rawEntries.map(transformEntry);
      return {
        entries,
        nextOffset: entries.length === ENTRIES_PAGE_SIZE ? pageParam + ENTRIES_PAGE_SIZE : null,
      };
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset,
    enabled: !!tripId,
    staleTime: ENTRIES_STALE_TIME,
    gcTime: 1000 * 60 * 30, // 30 minutes
  });
}

// Fetch a single entry by ID
export function useEntry(entryId: string) {
  return useQuery({
    queryKey: [...ENTRIES_QUERY_KEY, 'detail', entryId],
    queryFn: async (): Promise<EntryWithPlace> => {
      const response = await api.get(`/entries/${entryId}`);
      return transformEntry(response.data as Record<string, unknown>);
    },
    enabled: !!entryId,
    staleTime: ENTRIES_STALE_TIME,
    gcTime: 1000 * 60 * 30, // 30 minutes
  });
}

// Create a new entry
export function useCreateEntry() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateEntryInput): Promise<EntryWithPlace> => {
      logger.log('[useCreateEntry] Input received', {
        trip_id: input.trip_id,
        entry_type: input.entry_type,
        title: input.title,
        hasPlace: !!input.place,
        place: input.place,
      });

      // Build place.extra_data, merging google_photo_url and photo_import
      // provenance. Backend stores this as opaque JSONB on the place row.
      const extraData: Record<string, unknown> = {};
      if (input.place?.google_photo_url) {
        extraData.google_photo_url = input.place.google_photo_url;
      }
      if (input.photo_import) {
        extraData.photo_import = input.photo_import;
      }
      const hasExtraData = Object.keys(extraData).length > 0;

      // Transform to backend format
      const backendInput = {
        type: input.entry_type,
        title: input.title,
        notes: input.notes,
        link: input.link,
        date: input.entry_date,
        place: input.place
          ? {
              google_place_id: input.place.google_place_id,
              place_name: input.place.name,
              lat: input.place.latitude,
              lng: input.place.longitude,
              address: input.place.address,
              extra_data: hasExtraData ? extraData : undefined,
            }
          : undefined,
        pending_media_ids: input.pending_media_ids,
      };

      logger.log('[useCreateEntry] Sending to backend', {
        trip_id: input.trip_id,
        backendInput,
      });

      const response = await api.post(`/trips/${input.trip_id}/entries`, backendInput);

      logger.log('[useCreateEntry] Response from backend', {
        data: response.data,
        place: (response.data as Record<string, unknown>)?.place,
      });

      return transformEntry(response.data as Record<string, unknown>);
    },
    onSuccess: (data, variables) => {
      // Track entry creation
      Analytics.createEntry({
        entryType: data.entry_type,
        hasPlace: !!data.place,
        hasMedia:
          (data.media_files?.length ?? 0) > 0 || (variables.pending_media_ids?.length ?? 0) > 0,
      });

      // Invalidate entries for this trip
      queryClient.invalidateQueries({ queryKey: [...ENTRIES_QUERY_KEY, data.trip_id] });
      // Invalidate pending media query so photos don't appear on next entry creation
      queryClient.invalidateQueries({ queryKey: ['media', 'pending', data.trip_id] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : 'Failed to create entry';
      Alert.alert('Error', message);
    },
  });
}

// Cached shapes under ['entries', tripId, ...]: the flat list (useEntries) and
// the paginated feeds (useInfiniteEntries, one per sort order).
type EntriesListCache = EntryWithPlace[] | InfiniteData<EntriesPage> | undefined;

interface CachedMediaRow {
  id: string;
  url: string;
  thumbnail_url: string | null;
  status: MediaFile['status'];
  file_path?: string;
}

function patchEntriesListCache(
  cached: EntriesListCache,
  entryId: string,
  merge: (old: EntryWithPlace) => EntryWithPlace
): EntriesListCache {
  if (!cached) return cached;
  const patchArray = (entries: EntryWithPlace[]) => {
    const index = entries.findIndex((e) => e.id === entryId);
    if (index === -1) return entries;
    const next = entries.slice();
    next[index] = merge(entries[index]);
    return next;
  };
  if (Array.isArray(cached)) return patchArray(cached);
  if (!Array.isArray(cached.pages)) return cached;
  let changed = false;
  const pages = cached.pages.map((page) => {
    const entries = patchArray(page.entries);
    if (entries === page.entries) return page;
    changed = true;
    return { ...page, entries };
  });
  return changed ? { ...cached, pages } : cached;
}

/**
 * Apply a successful entry PATCH to the cache without refetching the trip's
 * entry lists. Previously this invalidated ['entries', tripId], which refetched
 * every active list under it - for the infinite trip feed, every loaded page in
 * sequence - to show one edited title.
 *
 * The PATCH response carries no media_files (the backend returns []), so cached
 * media is kept, refreshed from the entry's media query when that is settled
 * (photos can be added/removed in edit mode). Falls back to a real refetch when
 * the patch cannot be trusted: the sort key (entry_date) changed, or the entry's
 * media query is mid-refetch. Otherwise lists are only marked stale so the next
 * mount reconciles with the server.
 */
function applyEntryUpdateToCache(queryClient: QueryClient, data: EntryWithPlace) {
  const mediaKey = ['media', 'entry', data.id];
  const mediaState = queryClient.getQueryState(mediaKey);
  const mediaSettled =
    !!mediaState && !mediaState.isInvalidated && mediaState.fetchStatus === 'idle';
  const cachedMedia = queryClient.getQueryData<CachedMediaRow[]>(mediaKey);
  // Same filter the list endpoint applies: only uploaded files with a path.
  const latestMedia: MediaFile[] | undefined =
    mediaSettled && cachedMedia
      ? cachedMedia
          .filter((m) => m.status === 'uploaded' && !!m.file_path)
          .map((m) => ({ id: m.id, url: m.url, thumbnail_url: m.thumbnail_url, status: m.status }))
      : undefined;
  let needsRefetch = !!mediaState && !mediaSettled;

  const merge = (old: EntryWithPlace): EntryWithPlace => {
    if (old.entry_date !== data.entry_date) needsRefetch = true;
    return { ...old, ...data, media_files: latestMedia ?? old.media_files };
  };

  queryClient.setQueryData<EntryWithPlace>([...ENTRIES_QUERY_KEY, 'detail', data.id], (old) =>
    old ? merge(old) : data
  );

  const listKey = [...ENTRIES_QUERY_KEY, data.trip_id];
  queryClient.setQueriesData<EntriesListCache>({ queryKey: listKey }, (cached) =>
    patchEntriesListCache(cached, data.id, merge)
  );

  queryClient.invalidateQueries({
    queryKey: listKey,
    refetchType: needsRefetch ? 'active' : 'none',
  });
}

// Update an existing entry
export function useUpdateEntry() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      entryId,
      data,
    }: {
      entryId: string;
      data: UpdateEntryInput;
    }): Promise<EntryWithPlace> => {
      // Transform to backend format
      const backendInput: Record<string, unknown> = {};
      if (data.title !== undefined) backendInput.title = data.title;
      if (data.entry_type !== undefined) backendInput.type = data.entry_type;
      if (data.notes !== undefined) backendInput.notes = data.notes;
      if (data.link !== undefined) backendInput.link = data.link;
      if (data.entry_date !== undefined) backendInput.date = data.entry_date;
      if (data.place !== undefined) {
        backendInput.place = {
          google_place_id: data.place.google_place_id,
          place_name: data.place.name,
          lat: data.place.latitude,
          lng: data.place.longitude,
          address: data.place.address,
          extra_data: data.place.google_photo_url
            ? { google_photo_url: data.place.google_photo_url }
            : undefined,
        };
      }
      const response = await api.patch(`/entries/${entryId}`, backendInput);
      return transformEntry(response.data as Record<string, unknown>);
    },
    onSuccess: (data) => {
      applyEntryUpdateToCache(queryClient, data);
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : 'Failed to update entry';
      Alert.alert('Error', message);
    },
  });
}

// Delete an entry
export function useDeleteEntry() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ entryId }: { entryId: string; tripId: string }): Promise<void> => {
      await api.delete(`/entries/${entryId}`);
    },
    onSuccess: (_, variables) => {
      // Invalidate entries for this trip
      queryClient.invalidateQueries({ queryKey: [...ENTRIES_QUERY_KEY, variables.tripId] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : 'Failed to delete entry';
      Alert.alert('Error', message);
    },
  });
}
