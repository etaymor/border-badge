import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { preloadCountries } from '@hooks/useCountries';
import { storeOnboardingComplete } from '@services/api';
import { useAuthStore } from '@stores/authStore';

/**
 * Close the post-signup flow: persist the onboarding-complete flag, refresh
 * the passport data caches, and flip the auth flags so RootNavigator switches
 * to Main.
 *
 * Extracted from PaywallScreen: the post-paywall FirstQuizOffer screen is
 * the LAST post-signup step, so it -- not the paywall -- owns the finish.
 * The settled order (account creation before paywall, guarded by
 * needsPostSignupFlow; see docs/ONBOARDING_PAYWALL_FIX.md) is unchanged.
 */
export function useFinishOnboarding() {
  const queryClient = useQueryClient();
  const setHasCompletedOnboarding = useAuthStore((s) => s.setHasCompletedOnboarding);
  const setNeedsPostSignupFlow = useAuthStore((s) => s.setNeedsPostSignupFlow);

  return useCallback(async () => {
    // Passport must mount with countries on its first frame, or the stamps row
    // renders empty even though stats come from the migration-seeded
    // user-countries cache. Warm the module cache (instant when already loaded)
    // rather than invalidating it: invalidation nulled the cache, so the
    // passport mounted EMPTY and every mounted useCountries consumer reloaded
    // 228 unchanged rows from SQLite in the same frame as the navigator swap.
    const [persistResult] = await Promise.allSettled([
      storeOnboardingComplete(),
      preloadCountries(),
    ]);
    if (persistResult.status === 'rejected') {
      console.warn('Failed to persist onboarding complete flag:', persistResult.reason);
    }
    // Refresh user-countries in the background. Awaiting this network refetch
    // held the switch to Main for a full round trip; the passport renders from
    // the seeded cache and updates when the refetch lands.
    void queryClient.invalidateQueries({ queryKey: ['user-countries'] });
    setHasCompletedOnboarding(true);
    setNeedsPostSignupFlow(false);
  }, [queryClient, setHasCompletedOnboarding, setNeedsPostSignupFlow]);
}
