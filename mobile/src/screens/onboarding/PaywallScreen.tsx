/**
 * PaywallScreen - Onboarding paywall using RevenueCat's remote paywall UI
 *
 * Uses RevenueCat's dashboard-configured paywall for full customization.
 * This allows changing the paywall design without app updates.
 *
 * The user is already authenticated at this point (account created before
 * the paywall), so purchases attach to the Supabase UUID.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors } from '@constants/colors';
import { usePaywallPresentation } from '@hooks/usePaywallPresentation';
import { useWinbackOffer } from '@hooks/useWinbackOffer';
import type { OnboardingStackScreenProps } from '@navigation/types';
import { Analytics } from '@services/analytics';

type Props = OnboardingStackScreenProps<'Paywall'>;

export function PaywallScreen({ navigation }: Props) {
  const [isLoading, setIsLoading] = useState(true);
  const hasPresented = useRef(false);
  const { presentPaywall } = usePaywallPresentation('onboarding');
  const { presentWinback } = useWinbackOffer('onboarding');

  const handlePresentPaywall = useCallback(async () => {
    // Prevent double presentation
    if (hasPresented.current) return;
    hasPresented.current = true;

    // The spinner stays up through RevenueCat init + the offerings fetch and
    // goes only when the native paywall is actually presented.
    const { cancelled, error } = await presentPaywall({
      onPresenting: () => setIsLoading(false),
    });
    setIsLoading(false);

    // Track dismissal for non-purchase, non-cancel cases
    if (!cancelled && error) {
      Analytics.paywallDismissed({ location: 'onboarding' });
    }

    // Closing without buying earns a one-time $24.99/yr offer. Onboarding
    // moves on whatever the user does with it.
    if (cancelled) {
      await presentWinback('paywall_close');
    }

    // The post-signup flow ends at the first-quiz offer, which owns the
    // finish (useFinishOnboarding) — needsPostSignupFlow stays true until the
    // offer is answered, so the settled order is untouched.
    //
    // Use replace, not navigate: the paywall is consumed on present, and
    // hasPresented.current blocks any re-present. Leaving Paywall in the stack
    // would let a back-swipe from FirstQuizOffer return to a spent Paywall that
    // shows nothing (isLoading already false, re-present blocked) — a blank
    // screen. Replacing removes Paywall so back navigation can't reach it.
    navigation.replace('FirstQuizOffer');
  }, [presentPaywall, presentWinback, navigation]);

  useEffect(() => {
    // Small delay to ensure screen is mounted before presenting modal
    const timer = setTimeout(() => {
      handlePresentPaywall();
    }, 100);

    return () => clearTimeout(timer);
  }, [handlePresentPaywall]);

  // Show loading indicator while preparing to present paywall
  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.loadingContainer}>
        {isLoading && <ActivityIndicator size="large" color={colors.sunsetGold} />}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.warmCream,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
