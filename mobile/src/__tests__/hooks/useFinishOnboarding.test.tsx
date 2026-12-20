/**
 * useFinishOnboarding must not hold the Onboarding -> Main switch hostage.
 *
 * Bugs:
 * - it awaited queryClient.invalidateQueries(['user-countries']), i.e. a full
 *   network refetch, before flipping the auth flags that swap navigators, so
 *   the last onboarding tap sat dead for a round trip.
 * - it called invalidateCountriesCache(), nulling the (unchanged) 228-country
 *   module cache: every mounted useCountries consumer reloaded from SQLite in
 *   that frame, and the passport mounting next started from an EMPTY cache -
 *   the opposite of the comment's intent (stamps present on first frame).
 *
 * Contract: flags flip without waiting on the refetch (still triggered), the
 * countries cache is warmed rather than invalidated.
 */

import { act, renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

jest.mock('@services/api', () => ({
  storeOnboardingComplete: jest.fn().mockResolvedValue(undefined),
}));

const mockInvalidateCountriesCache = jest.fn();
const mockPreloadCountries = jest.fn().mockResolvedValue(undefined);
jest.mock('@hooks/useCountries', () => ({
  invalidateCountriesCache: () => mockInvalidateCountriesCache(),
  preloadCountries: () => mockPreloadCountries(),
}));

import { useFinishOnboarding } from '@hooks/useFinishOnboarding';
import { useAuthStore } from '@stores/authStore';

function setup() {
  const queryClient = new QueryClient();
  // A user-countries refetch that never settles (slow network).
  const invalidateSpy = jest
    .spyOn(queryClient, 'invalidateQueries')
    .mockImplementation(() => new Promise<void>(() => {}));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useFinishOnboarding(), { wrapper });
  return { result, invalidateSpy };
}

describe('useFinishOnboarding', () => {
  beforeEach(() => {
    useAuthStore.setState({ hasCompletedOnboarding: false, needsPostSignupFlow: true });
  });

  it('switches to Main without waiting for the user-countries refetch', async () => {
    const { result, invalidateSpy } = setup();

    await act(async () => {
      void result.current();
      // Let the finish's own awaits (persist flag, cache warm) settle.
      await new Promise((resolve) => setImmediate(resolve));
    });

    expect(useAuthStore.getState().hasCompletedOnboarding).toBe(true);
    expect(useAuthStore.getState().needsPostSignupFlow).toBe(false);
    // The refresh is still kicked off, just not awaited.
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['user-countries'] });
  });

  it('warms the countries cache instead of invalidating it', async () => {
    const { result } = setup();

    await act(async () => {
      void result.current();
      // Let the finish's own awaits (persist flag, cache warm) settle.
      await new Promise((resolve) => setImmediate(resolve));
    });

    expect(mockInvalidateCountriesCache).not.toHaveBeenCalled();
    expect(mockPreloadCountries).toHaveBeenCalled();
  });
});
