/**
 * Tests for useAuthSession hook.
 *
 * Covers:
 * - RevenueCat SDK initialization error handling
 * - Analytics tracking for SDK failures
 * - Subscription store sdkAvailable flag
 */

import { act, renderHook, waitFor } from '@testing-library/react-native';

import { useAuthSession } from '@hooks/useAuthSession';
import { useAuthStore } from '@stores/authStore';
import { useSubscriptionStore } from '@stores/subscriptionStore';
import { supabase } from '@services/supabase';
import * as apiModule from '@services/api';

// Type the mocks
const mockGetSession = supabase.auth.getSession as jest.Mock;
const mockOnAuthStateChange = supabase.auth.onAuthStateChange as jest.Mock;
const mockStoreTokens = apiModule.storeTokens as jest.Mock;

// Add getOnboardingComplete to the api mock (not in global jest.setup)
jest.mock('@services/api', () => ({
  ...jest.requireActual('@services/api'),
  api: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
    put: jest.fn(),
  },
  getStoredToken: jest.fn().mockResolvedValue('test-token'),
  storeTokens: jest.fn(),
  clearTokens: jest.fn(),
  setSignOutCallback: jest.fn(),
  getOnboardingComplete: jest.fn().mockResolvedValue(false),
}));

// Mock revenueCat service
jest.mock('@services/revenueCat', () => ({
  identifyUser: jest.fn(),
  logOutUser: jest.fn(),
  initializeRevenueCat: jest.fn(),
  prepareLogIn: jest.fn(),
  settleLogIn: jest.fn(),
  waitForLogIn: jest.fn(() => Promise.resolve(false)),
  ENTITLEMENT_ID: 'Full Access',
  isPremium: jest.fn(() => false),
  isTrialing: jest.fn(() => false),
  getSubscriptionPlan: jest.fn(() => null),
  getExpirationDate: jest.fn(() => null),
}));

// Mock analytics
jest.mock('@services/analytics', () => ({
  identifyUser: jest.fn(),
  resetUser: jest.fn(),
  Analytics: {
    subscriptionStatusChanged: jest.fn(),
    revenueCatError: jest.fn(),
    revenueCatIdentified: jest.fn(),
  },
}));

// Mock appGroupSync
jest.mock('@services/appGroupSync', () => ({
  syncSubscriptionToAppGroup: jest.fn().mockResolvedValue(undefined),
  syncUsageToAppGroup: jest.fn().mockResolvedValue(undefined),
}));

// Get mocked revenueCat functions
const mockRevenueCat = jest.requireMock('@services/revenueCat');
const mockAnalytics = jest.requireMock('@services/analytics');

const mockSession = {
  user: {
    id: 'test-user-123',
    email: 'test@example.com',
    user_metadata: { display_name: 'Test User' },
  },
  access_token: 'test-token',
  refresh_token: 'test-refresh',
};

describe('useAuthSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    // Reset stores
    useAuthStore.setState({
      session: null,
      isLoading: true,
      hasCompletedOnboarding: false,
    });
    useSubscriptionStore.setState({
      status: 'loading',
      sdkAvailable: true,
    });

    // Default mock behavior
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: jest.fn() } },
    });
    mockStoreTokens.mockResolvedValue(undefined);
    mockRevenueCat.identifyUser.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockRevenueCat.logOutUser.mockResolvedValue({
      entitlements: { active: {} },
    });
  });

  describe('RevenueCat error handling on session restore', () => {
    it('tracks analytics when identifyRevenueCatUser fails during session restore', async () => {
      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockRevenueCat.identifyUser.mockRejectedValue(new Error('SDK not initialized'));

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockRevenueCat.identifyUser).toHaveBeenCalledWith('test-user-123', {
          email: 'test@example.com',
          displayName: 'Test User',
        });
      });

      await waitFor(() => {
        expect(mockAnalytics.Analytics.revenueCatError).toHaveBeenCalledWith({
          action: 'identify',
          error: 'SDK not initialized',
        });
      });
    });

    it('sets sdkAvailable to false when identifyRevenueCatUser fails during session restore', async () => {
      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockRevenueCat.identifyUser.mockRejectedValue(new Error('Network error'));

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(useSubscriptionStore.getState().sdkAvailable).toBe(false);
      });
    });

    it('keeps sdkAvailable true when identifyRevenueCatUser succeeds', async () => {
      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockRevenueCat.identifyUser.mockResolvedValue({
        entitlements: { active: {} },
      });

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockRevenueCat.identifyUser).toHaveBeenCalled();
      });

      // sdkAvailable should remain true
      expect(useSubscriptionStore.getState().sdkAvailable).toBe(true);
    });
  });

  describe('RevenueCat error handling on auth state change', () => {
    it('tracks analytics when identifyRevenueCatUser fails on sign-in', async () => {
      // Start with no session
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: typeof mockSession | null) => void;
      mockOnAuthStateChange.mockImplementation((callback) => {
        authChangeCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      mockRevenueCat.identifyUser.mockRejectedValue(new Error('Invalid API key'));

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockOnAuthStateChange).toHaveBeenCalled();
      });

      // Simulate sign-in event
      authChangeCallback!('SIGNED_IN', mockSession);

      await waitFor(() => {
        expect(mockAnalytics.Analytics.revenueCatError).toHaveBeenCalledWith({
          action: 'identify',
          error: 'Invalid API key',
        });
      });
    });

    it('sets sdkAvailable to false on sign-in RevenueCat failure', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: typeof mockSession | null) => void;
      mockOnAuthStateChange.mockImplementation((callback) => {
        authChangeCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      mockRevenueCat.identifyUser.mockRejectedValue(new Error('Network timeout'));

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockOnAuthStateChange).toHaveBeenCalled();
      });

      authChangeCallback!('SIGNED_IN', mockSession);

      await waitFor(() => {
        expect(useSubscriptionStore.getState().sdkAvailable).toBe(false);
      });
    });

    it('tracks analytics when logOutRevenueCatUser fails on sign-out', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: typeof mockSession | null) => void;
      mockOnAuthStateChange.mockImplementation((callback) => {
        authChangeCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      mockRevenueCat.logOutUser.mockRejectedValue(new Error('Logout failed'));

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockOnAuthStateChange).toHaveBeenCalled();
      });

      // Simulate sign-out event
      authChangeCallback!('SIGNED_OUT', null);

      await waitFor(() => {
        expect(mockAnalytics.Analytics.revenueCatError).toHaveBeenCalledWith({
          action: 'logout',
          error: 'Logout failed',
        });
      });
    });
  });

  describe('App readiness', () => {
    it('becomes ready even when RevenueCat fails', async () => {
      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockRevenueCat.identifyUser.mockRejectedValue(new Error('SDK crash'));

      const { result } = renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(result.current.isAppReady).toBe(true);
      });
    });
  });

  describe('Stale subscription status (persisted store)', () => {
    it('resets stale premium status to loading on session restore before RevenueCat validates', async () => {
      // Simulate persisted store from a previous session where user was premium
      useSubscriptionStore.setState({
        status: 'premium',
        plan: 'annual',
        expirationDate: '2026-03-01T00:00:00.000Z',
        sdkAvailable: true,
      });

      // RevenueCat will eventually say user is free (trial expired)
      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockRevenueCat.identifyUser.mockResolvedValue({
        entitlements: { active: {} },
      });

      // Delay RevenueCat response so we can observe the intermediate 'loading' state
      let resolveIdentify: (value: unknown) => void;
      mockRevenueCat.identifyUser.mockReturnValue(
        new Promise((resolve) => {
          resolveIdentify = resolve;
        })
      );

      renderHook(() => useAuthSession());

      // Status should be reset to 'loading' immediately when the session is
      // restored, before RevenueCat has a chance to respond.
      await waitFor(() => {
        expect(useSubscriptionStore.getState().status).toBe('loading');
      });

      // Now let RevenueCat respond
      resolveIdentify!({ entitlements: { active: {} } });

      // After RevenueCat responds, status should be 'free'
      await waitFor(() => {
        expect(useSubscriptionStore.getState().status).toBe('free');
      });
    });

    it('clears stale premium status when RevenueCat SDK fails on session restore', async () => {
      // Simulate persisted store from a previous session where user was premium
      useSubscriptionStore.setState({
        status: 'premium',
        plan: 'annual',
        expirationDate: '2026-03-01T00:00:00.000Z',
        sdkAvailable: true,
      });

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockRevenueCat.identifyUser.mockRejectedValue(new Error('Network error'));

      renderHook(() => useAuthSession());

      // After SDK failure, status should fall back to 'free', not remain stale 'premium'
      await waitFor(() => {
        expect(useSubscriptionStore.getState().status).toBe('free');
      });

      // plan and expirationDate should also be cleared to prevent stale metadata
      expect(useSubscriptionStore.getState().plan).toBeNull();
      expect(useSubscriptionStore.getState().expirationDate).toBeNull();
    });

    it('does not update subscription store if user signs out while syncRevenueCat is in-flight', async () => {
      // Make isPremium return true so setCustomerInfo actually sets premium status
      mockRevenueCat.isPremium.mockReturnValue(true);
      mockRevenueCat.getSubscriptionPlan.mockReturnValue('annual');
      mockRevenueCat.getExpirationDate.mockReturnValue(new Date('2027-01-01'));

      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: typeof mockSession | null) => void;
      mockOnAuthStateChange.mockImplementation((callback) => {
        authChangeCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      // RevenueCat identify takes a while to resolve
      let resolveIdentify: (value: unknown) => void;
      mockRevenueCat.identifyUser.mockReturnValue(
        new Promise((resolve) => {
          resolveIdentify = resolve;
        })
      );

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockOnAuthStateChange).toHaveBeenCalled();
      });

      // User signs in → triggers syncRevenueCat (which is now pending)
      authChangeCallback!('SIGNED_IN', mockSession);

      await waitFor(() => {
        expect(mockRevenueCat.identifyUser).toHaveBeenCalledWith('test-user-123', {
          email: 'test@example.com',
          displayName: 'Test User',
        });
      });

      // User signs out BEFORE RevenueCat responds → store is reset
      authChangeCallback!('SIGNED_OUT', null);

      await waitFor(() => {
        expect(useSubscriptionStore.getState().status).toBe('free');
      });

      // Now RevenueCat finally resolves with premium customer info
      resolveIdentify!({
        entitlements: {
          active: {
            'Full Access': {
              identifier: 'Full Access',
              isActive: true,
              periodType: 'NORMAL',
              productIdentifier: 'com.atlasi.app.Annual',
              expirationDate: '2027-01-01T00:00:00.000Z',
            },
          },
        },
      });

      // Wait a tick for the promise to settle
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Store should NOT have been updated to premium — the session was invalidated
      expect(useSubscriptionStore.getState().status).toBe('free');
    });

    it('passes AbortSignal to subscription verify API call so it can be cancelled on sign-out', async () => {
      const mockApiPost = apiModule.api.post as jest.Mock;

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockRevenueCat.identifyUser.mockResolvedValue({
        entitlements: { active: {} },
      });
      mockApiPost.mockResolvedValue({ data: {} });

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockApiPost).toHaveBeenCalledWith(
          '/subscriptions/verify',
          undefined,
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        );
      });
    });

    it('syncs downgrade to backend when RevenueCat says user is no longer premium', async () => {
      const mockApiPost = apiModule.api.post as jest.Mock;

      // User was premium before
      useSubscriptionStore.setState({
        status: 'premium',
        plan: 'annual',
        sdkAvailable: true,
      });

      // RevenueCat now says free (trial/subscription expired)
      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockRevenueCat.identifyUser.mockResolvedValue({
        entitlements: { active: {} },
      });
      mockRevenueCat.isPremium.mockReturnValue(false);
      mockApiPost.mockResolvedValue({ data: {} });

      renderHook(() => useAuthSession());

      // Should call verify to sync the downgrade to backend
      await waitFor(() => {
        expect(mockApiPost).toHaveBeenCalledWith(
          '/subscriptions/verify',
          undefined,
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        );
      });
    });
  });

  describe('TOKEN_REFRESHED minimal path (hourly background rotation)', () => {
    // A fresh session carrying rotated tokens, as Supabase emits on refresh.
    const refreshedSession = {
      user: {
        id: 'test-user-123',
        email: 'test@example.com',
        user_metadata: { display_name: 'Test User' },
      },
      access_token: 'rotated-access-token',
      refresh_token: 'rotated-refresh-token',
    };

    async function fireTokenRefreshed(): Promise<void> {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: typeof mockSession | null) => void;
      mockOnAuthStateChange.mockImplementation((callback) => {
        authChangeCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockOnAuthStateChange).toHaveBeenCalled();
      });

      authChangeCallback!('TOKEN_REFRESHED', refreshedSession);
    }

    it('stores the rotated tokens', async () => {
      await fireTokenRefreshed();

      await waitFor(() => {
        expect(mockStoreTokens).toHaveBeenCalledWith(
          'rotated-access-token',
          'rotated-refresh-token'
        );
      });
    });

    it('does NOT re-identify the RevenueCat user', async () => {
      await fireTokenRefreshed();

      // Give any (incorrectly triggered) async cascade a chance to run.
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockRevenueCat.identifyUser).not.toHaveBeenCalled();
    });

    it('does NOT call /subscriptions/verify or /subscriptions/usage', async () => {
      const mockApiPost = apiModule.api.post as jest.Mock;
      const mockApiGet = apiModule.api.get as jest.Mock;

      await fireTokenRefreshed();

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockApiPost).not.toHaveBeenCalled();
      expect(mockApiGet).not.toHaveBeenCalled();
    });

    it('does NOT re-identify analytics or set the ad-SDK user id', async () => {
      await fireTokenRefreshed();

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockAnalytics.identifyUser).not.toHaveBeenCalled();
    });

    it('does NOT re-read onboarding completion', async () => {
      const mockGetOnboardingComplete = apiModule.getOnboardingComplete as jest.Mock;

      await fireTokenRefreshed();

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockGetOnboardingComplete).not.toHaveBeenCalled();
    });

    it('does NOT flip subscription status to loading (no premium-gate flicker)', async () => {
      // Seed a settled premium status as if from a previous validated session.
      useSubscriptionStore.setState({ status: 'premium', sdkAvailable: true });

      await fireTokenRefreshed();

      await new Promise((resolve) => setTimeout(resolve, 50));

      // syncRevenueCat would flip this to 'loading' first; the minimal path must
      // leave the settled status untouched.
      expect(useSubscriptionStore.getState().status).toBe('premium');
    });
  });

  describe('SIGNED_IN still runs the full cascade', () => {
    it('stores tokens, identifies RevenueCat, and fetches usage on sign-in', async () => {
      const mockApiGet = apiModule.api.get as jest.Mock;
      const mockGetOnboardingComplete = apiModule.getOnboardingComplete as jest.Mock;
      mockApiGet.mockResolvedValue({
        data: {
          share_extension_count: 0,
          share_extension_period_start: null,
          photo_import_count: 0,
        },
      });

      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: typeof mockSession | null) => void;
      mockOnAuthStateChange.mockImplementation((callback) => {
        authChangeCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      renderHook(() => useAuthSession());

      await waitFor(() => {
        expect(mockOnAuthStateChange).toHaveBeenCalled();
      });

      authChangeCallback!('SIGNED_IN', mockSession);

      // Full cascade: token store + RevenueCat identify + usage fetch + onboarding read.
      await waitFor(() => {
        expect(mockStoreTokens).toHaveBeenCalledWith('test-token', 'test-refresh');
      });
      await waitFor(() => {
        expect(mockRevenueCat.identifyUser).toHaveBeenCalledWith('test-user-123', {
          email: 'test@example.com',
          displayName: 'Test User',
        });
      });
      await waitFor(() => {
        expect(mockApiGet).toHaveBeenCalledWith('/subscriptions/usage');
      });
      await waitFor(() => {
        expect(mockGetOnboardingComplete).toHaveBeenCalled();
      });
    });
  });
});

describe('useAuthSession store subscription', () => {
  beforeEach(() => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: jest.fn() } },
    });
  });

  it('does not re-render the App root when the session refreshes', async () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useAuthSession();
    });
    await waitFor(() => expect(result.current.isAppReady).toBe(true));
    const before = renders;

    act(() => {
      // Hourly TOKEN_REFRESHED lands as a session write; actions never change.
      useAuthStore.setState({ session: { ...mockSession, access_token: 'refreshed' } as never });
      useAuthStore.setState({ hasCompletedOnboarding: true });
    });
    expect(renders).toBe(before);
  });
});
