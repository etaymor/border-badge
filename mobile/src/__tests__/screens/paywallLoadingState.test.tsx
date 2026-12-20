/**
 * The paywall screens keep their loading state until RevenueCat's paywall is
 * actually on screen.
 *
 * presentPaywall() awaits initializeRevenueCat, waitForLogIn and getOfferings
 * (network) before RevenueCatUI.presentPaywall. The onboarding PaywallScreen
 * used to hide its spinner before that await, leaving a blank cream screen for
 * the whole fetch. The hook now reports the moment it hands off to the native
 * paywall (`onPresenting`), and the screen hides the spinner only then.
 */

import { act, renderHook } from '@testing-library/react-native';
import Purchases from 'react-native-purchases';
import RevenueCatUI, { PAYWALL_RESULT } from 'react-native-purchases-ui';
import { ActivityIndicator } from 'react-native';

import { render, screen } from '../utils/testUtils';

import type { OnboardingStackScreenProps, RootStackScreenProps } from '@navigation/types';

jest.mock('@services/analytics', () => ({
  Analytics: {
    viewPaywall: jest.fn(),
    purchaseCancelled: jest.fn(),
    purchaseCompleted: jest.fn(),
    purchaseFailed: jest.fn(),
    paywallDismissed: jest.fn(),
    winbackShown: jest.fn(),
    subscriptionStatusChanged: jest.fn(),
  },
}));

let resolveOfferings: (v: unknown) => void = () => {};
jest.mock('@services/revenueCat', () => ({
  ...jest.requireActual('@services/revenueCat'),
  initializeRevenueCat: jest.fn().mockResolvedValue(undefined),
  waitForLogIn: jest.fn().mockResolvedValue(true),
}));
jest.mock('@hooks/useWinbackOffer', () => ({
  useWinbackOffer: () => ({ presentWinback: jest.fn().mockResolvedValue(null) }),
}));

import { usePaywallPresentation } from '@hooks/usePaywallPresentation';
import { PaywallScreen } from '@screens/onboarding/PaywallScreen';
import { PaywallModalScreen } from '@screens/paywall/PaywallModalScreen';

const currentOffering = { identifier: 'default', availablePackages: [] };
const mockGetOfferings = Purchases.getOfferings as jest.Mock;
const mockPresentPaywall = RevenueCatUI.presentPaywall as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  mockGetOfferings.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveOfferings = resolve;
      })
  );
  // The native paywall stays up until the test ends.
  mockPresentPaywall.mockImplementation(() => new Promise(() => {}));
});

afterEach(() => {
  jest.useRealTimers();
});

async function finishOfferings() {
  await act(async () => {
    resolveOfferings({ current: currentOffering, all: { default: currentOffering } });
    await jest.runAllTimersAsync();
  });
}

describe('usePaywallPresentation onPresenting', () => {
  it('fires only after offerings resolve, right before the native paywall', async () => {
    const onPresenting = jest.fn();
    const { result } = renderHook(() => usePaywallPresentation('onboarding'));
    await act(async () => {
      result.current.presentPaywall({ onPresenting });
      await jest.runAllTimersAsync();
    });
    expect(onPresenting).not.toHaveBeenCalled();
    expect(mockPresentPaywall).not.toHaveBeenCalled();

    await finishOfferings();
    expect(onPresenting).toHaveBeenCalledTimes(1);
    expect(mockPresentPaywall).toHaveBeenCalledTimes(1);
    expect(onPresenting.mock.invocationCallOrder[0]).toBeLessThan(
      mockPresentPaywall.mock.invocationCallOrder[0]
    );
  });

  it('does not fire when there is no offering to present', async () => {
    const onPresenting = jest.fn();
    const { result } = renderHook(() => usePaywallPresentation('onboarding'));
    let outcome: unknown;
    await act(async () => {
      const p = result.current.presentPaywall({ onPresenting });
      await jest.runAllTimersAsync();
      resolveOfferings({ current: null, all: {} });
      await jest.runAllTimersAsync();
      outcome = await p;
    });
    expect(onPresenting).not.toHaveBeenCalled();
    expect(outcome).toEqual(expect.objectContaining({ result: PAYWALL_RESULT.ERROR }));
  });
});

describe('onboarding PaywallScreen', () => {
  it('keeps the spinner up while RevenueCat loads, hides it once the paywall presents', async () => {
    const navigation = {
      navigate: jest.fn(),
      replace: jest.fn(),
    } as unknown as OnboardingStackScreenProps<'Paywall'>['navigation'];
    render(
      <PaywallScreen
        navigation={navigation}
        route={{ key: 'p', name: 'Paywall' } as OnboardingStackScreenProps<'Paywall'>['route']}
      />
    );
    await act(async () => {
      await jest.runAllTimersAsync();
    });
    // Offerings still in flight: the spinner must still be showing.
    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(1);

    await finishOfferings();
    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
  });
});

describe('PaywallModalScreen', () => {
  it('shows the loading button from the first frame (no View Options flash before auto-present)', () => {
    const navigation = {
      goBack: jest.fn(),
      addListener: jest.fn(() => jest.fn()),
    } as unknown as RootStackScreenProps<'PaywallModal'>['navigation'];
    render(
      <PaywallModalScreen
        navigation={navigation}
        route={
          {
            key: 'm',
            name: 'PaywallModal',
            params: { feature: 'entries' },
          } as RootStackScreenProps<'PaywallModal'>['route']
        }
      />
    );
    expect(screen.queryByText('View Options')).toBeNull();
    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(1);
  });
});
