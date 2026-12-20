import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient, UseQueryResult } from '@tanstack/react-query';

import { api } from '@services/api';
import { Analytics } from '@services/analytics';
import { getLocalUserCountries, type LocalUserCountry } from '@services/countriesDb';
import { useAuthStore, selectSession, selectIsMigrating } from '@stores/authStore';

export interface UserCountry {
  id: string;
  user_id: string;
  country_code: string;
  status: 'visited' | 'wishlist';
  created_at: string;
  added_during_onboarding: boolean;
}

// Dynamic query key to isolate cache per user session
function getUserCountriesKey(sessionId: string | null) {
  return ['user-countries', sessionId] as const;
}

/**
 * Convert LocalUserCountry (SQLite) to UserCountry (API format).
 */
function localToUserCountry(local: LocalUserCountry, userId: string): UserCountry {
  return {
    id: local.id,
    user_id: userId,
    country_code: local.country_code,
    status: local.status,
    created_at: local.created_at,
    added_during_onboarding: local.added_during_onboarding,
  };
}

export function useUserCountries(): UseQueryResult<UserCountry[], Error> {
  const session = useAuthStore(selectSession);
  const isMigrating = useAuthStore(selectIsMigrating);
  const queryKey = getUserCountriesKey(session?.user?.id ?? null);
  const userId = session?.user?.id ?? 'temp';

  // Local SQLite data - loaded on mount for immediate display
  const [localData, setLocalData] = useState<UserCountry[]>([]);
  const [localLoaded, setLocalLoaded] = useState(false);

  // Load from SQLite on mount
  // This provides instant data before any network calls
  useEffect(() => {
    let isMounted = true;

    getLocalUserCountries()
      .then((data) => {
        if (isMounted && data.length > 0) {
          setLocalData(data.map((d) => localToUserCountry(d, userId)));
        }
      })
      .catch((err) => {
        console.warn('Failed to load local user countries:', err);
      })
      .finally(() => {
        if (isMounted) {
          setLocalLoaded(true);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [userId]);

  const query = useQuery({
    queryKey,
    queryFn: async (): Promise<UserCountry[]> => {
      const response = await api.get('/countries/user');
      return response.data;
    },
    enabled: !!session && !isMigrating, // avoid premature empty responses while migration runs
  });

  // Priority order for data:
  // 1. Query data (from API/cache) - most authoritative when available
  // 2. Local SQLite data - instant display during onboarding transition
  //
  // If the query has no data yet (or an empty response during the migration
  // race) but we have local data, use local data immediately. This prevents the
  // empty/zero state flash after onboarding.
  //
  // Do NOT fall back just because the query is (re)fetching: localData is a
  // mount-time snapshot, so after any add/remove invalidation it would replace
  // fresh (and optimistically updated) cache data with stale rows — countries
  // vanish and reappear when the refetch lands.
  const shouldUseLocal =
    localLoaded &&
    localData.length > 0 &&
    !query.isError &&
    (isMigrating || !query.data || query.data.length === 0);

  if (shouldUseLocal) {
    return {
      ...query,
      data: localData,
      isLoading: false,
      isFetching: query.isFetching,
      isPending: false,
      isSuccess: true,
    } as unknown as UseQueryResult<UserCountry[], Error>;
  }

  return query;
}

interface AddUserCountryInput {
  country_code: string;
  status: 'visited' | 'wishlist';
}

type UserCountriesSnapshot = Array<[readonly unknown[], UserCountry[] | undefined]>;

interface OptimisticContext {
  previous: UserCountriesSnapshot;
}

/**
 * Apply an optimistic transform to every cached user-countries list (any
 * session key) and return a snapshot for rollback.
 */
async function applyOptimistic(
  queryClient: ReturnType<typeof useQueryClient>,
  transform: (list: UserCountry[]) => UserCountry[]
): Promise<OptimisticContext> {
  // Cancel in-flight refetches so they can't overwrite the optimistic state
  await queryClient.cancelQueries({ queryKey: ['user-countries'] });
  const previous = queryClient.getQueriesData<UserCountry[]>({ queryKey: ['user-countries'] });
  for (const [key, list] of previous) {
    if (list) {
      queryClient.setQueryData<UserCountry[]>(key, transform(list));
    }
  }
  return { previous };
}

function rollback(
  queryClient: ReturnType<typeof useQueryClient>,
  context: OptimisticContext | undefined
) {
  if (!context) return;
  for (const [key, list] of context.previous) {
    queryClient.setQueryData(key, list);
  }
}

export function useAddUserCountry() {
  const queryClient = useQueryClient();

  return useMutation<unknown, Error, AddUserCountryInput, OptimisticContext>({
    mutationFn: async ({ country_code, status }: AddUserCountryInput) => {
      const response = await api.post('/countries/user', { country_code, status });
      return response.data;
    },
    onMutate: ({ country_code, status }) =>
      applyOptimistic(queryClient, (list) => {
        // Server upserts on (user, country): update status in place if present
        if (list.some((uc) => uc.country_code === country_code)) {
          return list.map((uc) => (uc.country_code === country_code ? { ...uc, status } : uc));
        }
        // Server orders by created_at desc, so a new row goes first
        const optimistic: UserCountry = {
          id: `optimistic-${country_code}`,
          user_id: list[0]?.user_id ?? '',
          country_code,
          status,
          created_at: new Date().toISOString(),
          added_during_onboarding: false,
        };
        return [optimistic, ...list];
      }),
    onSuccess: (_, variables) => {
      // Track country addition
      if (variables.status === 'visited') {
        Analytics.addCountryVisited(variables.country_code);
      } else {
        Analytics.addCountryWishlist(variables.country_code);
      }
    },
    onError: (error, _variables, context) => {
      rollback(queryClient, context);
      console.error('Failed to add country:', error);
      // Error UI is handled by the calling component via mutation options
    },
    onSettled: () => {
      // Invalidate all user-countries queries (any session) to reconcile with server
      queryClient.invalidateQueries({ queryKey: ['user-countries'] });
    },
  });
}

export function useRemoveUserCountry() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, string, OptimisticContext>({
    mutationFn: async (countryCode: string) => {
      await api.delete(`/countries/user/by-code/${countryCode}`);
    },
    onMutate: (countryCode) =>
      applyOptimistic(queryClient, (list) => list.filter((uc) => uc.country_code !== countryCode)),
    onError: (error, _variables, context) => {
      rollback(queryClient, context);
      console.error('Failed to remove country:', error);
      // Error UI is handled by the calling component via mutation options
    },
    onSettled: () => {
      // Invalidate all user-countries queries (any session) to reconcile with server
      queryClient.invalidateQueries({ queryKey: ['user-countries'] });
    },
  });
}
