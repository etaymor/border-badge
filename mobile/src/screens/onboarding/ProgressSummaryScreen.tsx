import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Animated,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OnboardingHeaderSpacer } from '@components/onboarding/OnboardingHeader';
import { OnboardingShareOverlay, type OnboardingShareContext } from '@components/share';
import { Text } from '@components/ui';
import { colors } from '@constants/colors';
import {
  CONTINENT_TOTALS,
  estimateTravelerPercentile,
  getCountryRarity,
} from '@constants/countryRarity';
import { ALL_REGIONS } from '@constants/regions';
import { fonts } from '@constants/typography';
import { useCountries } from '@hooks/useCountries';
import { useReducedMotion } from '@hooks/useReducedMotion';
import { useScreenEntrance } from '@hooks/useScreenEntrance';
import type { OnboardingStackScreenProps } from '@navigation/types';
import { Analytics } from '@services/analytics';
import {
  useOnboardingStore,
  selectSelectedCountries,
  selectHomeCountry,
  selectMotivationTags,
  selectPersonaTags,
} from '@stores/onboardingStore';
import { getTravelStatus } from '@utils/travelTier';

import { getStampImage } from '../../assets/stampImages';

type Props = OnboardingStackScreenProps<'ProgressSummary'>;

// Only animate the first N stamps individually; the rest appear instantly.
// This prevents 50+ simultaneous Spring animations + haptic pulses.
const ANIMATED_STAMP_CAP = 10;

// Stamp layout calculation - clean grid with slight rotation
function calculateStampPositions(count: number, containerWidth: number) {
  const cols = count <= 4 ? 2 : count <= 9 ? 3 : 4;
  const gap = 12;
  const stampSize = (containerWidth - (cols - 1) * gap) / cols;
  const positions: { x: number; y: number; rotation: number; size: number }[] = [];

  // Seeded random for consistent rotations
  const seededRandom = (seed: number) => {
    const x = Math.sin(seed) * 10000;
    return x - Math.floor(x);
  };

  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const rotation = (seededRandom(i * 17) - 0.5) * 8; // -4 to +4 degrees

    positions.push({
      x: col * (stampSize + gap),
      y: row * (stampSize + gap),
      rotation,
      size: stampSize,
    });
  }

  return positions;
}

export function ProgressSummaryScreen({ navigation }: Props) {
  const { width: screenWidth } = useWindowDimensions();
  const selectedCountries = useOnboardingStore(selectSelectedCountries);
  const homeCountry = useOnboardingStore(selectHomeCountry);
  const motivationTags = useOnboardingStore(selectMotivationTags);
  const personaTags = useOnboardingStore(selectPersonaTags);
  const { data: allCountriesData } = useCountries();
  const reduceMotion = useReducedMotion();

  // Premium entrance animation
  const { getAnimatedStyle, getButtonStyle } = useScreenEntrance({ elementCount: 4 });

  // Track screen view with countries count
  useEffect(() => {
    // Include home country in the count for tracking
    const countriesCount = new Set([...selectedCountries, ...(homeCountry ? [homeCountry] : [])])
      .size;
    Analytics.viewOnboardingProgress(countriesCount);
  }, [selectedCountries, homeCountry]);

  // Share overlay state
  const [showShareOverlay, setShowShareOverlay] = useState(false);

  // Include home country in visited count if set
  const allVisitedCountries = useMemo(() => {
    const countries = new Set(selectedCountries);
    if (homeCountry) countries.add(homeCountry);
    return Array.from(countries);
  }, [selectedCountries, homeCountry]);

  const visitedCount = allVisitedCountries.length;
  const visibleStamps = allVisitedCountries;
  const travelerPercentile = useMemo(
    () => estimateTravelerPercentile(visitedCount),
    [visitedCount]
  );

  // Build share context from visited countries
  const shareContext: OnboardingShareContext | null = useMemo(() => {
    if (allCountriesData.length === 0 || allVisitedCountries.length === 0) {
      return null;
    }

    // Get country data for visited countries
    const visitedCountryData = allCountriesData.filter((c) => allVisitedCountries.includes(c.code));

    // Calculate unique regions and subregions
    const regions = [...new Set(visitedCountryData.map((c) => c.region))];
    const subregions = [
      ...new Set(visitedCountryData.map((c) => c.subregion).filter(Boolean)),
    ] as string[];

    // Get travel tier
    const travelTier = getTravelStatus(allVisitedCountries.length);

    // Calculate continent stats for share cards
    const continentStats = ALL_REGIONS.map((region) => {
      const visitedInRegion = visitedCountryData.filter((c) => c.region === region);

      // Find rarest visited country (highest rarity score)
      let rarestCountryCode: string | null = null;
      if (visitedInRegion.length > 0) {
        const rarest = visitedInRegion.reduce((best, c) =>
          getCountryRarity(c.code) > getCountryRarity(best.code) ? c : best
        );
        rarestCountryCode = rarest.code;
      }

      return {
        name: region,
        visitedCount: visitedInRegion.length,
        totalCount: CONTINENT_TOTALS[region] || 0,
        rarestCountryCode,
      };
    });

    return {
      visitedCountries: allVisitedCountries,
      totalCountries: allVisitedCountries.length,
      regions,
      regionCount: regions.length,
      subregions,
      subregionCount: subregions.length,
      travelTier,
      continentStats,
      motivationTags,
      personaTags,
      homeCountry,
    };
  }, [allCountriesData, allVisitedCountries, motivationTags, personaTags, homeCountry]);

  // Handle share button press
  const handleShare = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setShowShareOverlay(true);
  }, []);

  // Handle share overlay dismiss
  const handleDismissShare = useCallback(() => {
    setShowShareOverlay(false);
  }, []);

  const containerWidth = screenWidth - 32; // 16px padding on each side
  const stampPositions = useMemo(
    () => calculateStampPositions(visibleStamps.length, containerWidth),
    [visibleStamps.length, containerWidth]
  );

  // Calculate stamp grid height
  const gridHeight = useMemo(() => {
    if (stampPositions.length === 0) return 200;
    const lastPos = stampPositions[stampPositions.length - 1];
    return lastPos.y + lastPos.size + 16;
  }, [stampPositions]);

  // Per-stamp entrance values (staggered pop with haptics). Created during
  // render via useMemo so the FIRST frame already binds to them: animated
  // stamps start hidden and stay hidden until their pop, instead of drawing
  // visible from a placeholder and vanishing on the next re-render. Stamps
  // beyond the cap get no value and render statically visible.
  const animatedStampCount = Math.min(visibleStamps.length, ANIMATED_STAMP_CAP);
  const stampAnimations = useMemo(
    () =>
      Array.from({ length: animatedStampCount }, () => new Animated.Value(reduceMotion ? 1 : 0)),
    [animatedStampCount, reduceMotion]
  );

  // Run stamp animations with cleanup (content-specific - staggered pop with haptics)
  useEffect(() => {
    if (reduceMotion) {
      stampAnimations.forEach((anim) => anim.setValue(1));
      return;
    }

    const timeoutIds: ReturnType<typeof setTimeout>[] = [];

    const stampDelay = 500;
    const staggerDelay = 80;
    const animateCount = stampAnimations.length;

    // Only animate the first ANIMATED_STAMP_CAP stamps individually
    for (let index = 0; index < animateCount; index++) {
      const timeoutId = setTimeout(
        () => {
          if (stampAnimations[index]) {
            Animated.spring(stampAnimations[index], {
              toValue: 1,
              friction: 8,
              tension: 100,
              useNativeDriver: true,
            }).start();
          }
        },
        stampDelay + index * staggerDelay
      );
      timeoutIds.push(timeoutId);
    }

    // 3 celebratory haptic pulses instead of one per stamp
    if (visibleStamps.length > 0) {
      const h1 = setTimeout(() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }, stampDelay);
      timeoutIds.push(h1);

      const h2 = setTimeout(
        () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        },
        stampDelay + Math.floor(animateCount / 2) * staggerDelay
      );
      timeoutIds.push(h2);

      const h3 = setTimeout(
        () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        },
        stampDelay + animateCount * staggerDelay
      );
      timeoutIds.push(h3);
    }

    return () => {
      timeoutIds.forEach(clearTimeout);
    };
  }, [visibleStamps.length, stampAnimations, reduceMotion]);

  const handleContinue = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    // LAUNCH_SIMPLIFICATION: Skip paywall, go directly to name entry
    navigation.navigate('NameEntry');
  };

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        {/* Space for the shared onboarding header (rendered by the stack).
            Kept outside the ScrollView so content never scrolls under it. */}
        <OnboardingHeaderSpacer />

        <View style={styles.content}>
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            bounces={true}
          >
            {/* Title */}
            <Animated.View style={[styles.header, getAnimatedStyle(1)]}>
              <Text style={styles.headerTitle}>Look at you go!</Text>
              <Text style={styles.headerSubtitle}>
                {visitedCount} countries and counting. Top {travelerPercentile}% traveler.
              </Text>
            </Animated.View>

            {/* Share button - above stamps */}
            {shareContext && (
              <Animated.View style={getAnimatedStyle(2)}>
                <TouchableOpacity
                  style={styles.shareButton}
                  onPress={handleShare}
                  activeOpacity={0.8}
                >
                  <Ionicons name="share-outline" size={18} color={colors.midnightNavy} />
                  <Text style={styles.shareButtonText}>Share Your Atlas</Text>
                </TouchableOpacity>
              </Animated.View>
            )}

            {/* Stamp Grid */}
            <View style={styles.stampSection}>
              {visibleStamps.length > 0 ? (
                <View style={[styles.stampGrid, { height: gridHeight }]}>
                  {visibleStamps.map((code, index) => {
                    const stampImage = getStampImage(code);
                    const pos = stampPositions[index];
                    const animValue = stampAnimations[index];

                    if (!stampImage || !pos) return null;

                    return (
                      <Animated.View
                        key={code}
                        style={[
                          styles.stampWrapper,
                          {
                            left: pos.x,
                            top: pos.y,
                            width: pos.size,
                            height: pos.size,
                            transform: animValue
                              ? [
                                  { rotate: `${pos.rotation}deg` },
                                  {
                                    scale: animValue.interpolate({
                                      inputRange: [0, 1],
                                      outputRange: [0.5, 1],
                                    }),
                                  },
                                ]
                              : [{ rotate: `${pos.rotation}deg` }],
                            opacity: animValue ?? 1,
                          },
                        ]}
                      >
                        <ExpoImage
                          testID={`progress-stamp-${code}`}
                          source={stampImage}
                          style={styles.stampImage}
                          contentFit="contain"
                          recyclingKey={code}
                          cachePolicy="memory-disk"
                        />
                      </Animated.View>
                    );
                  })}
                </View>
              ) : (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyText}>Your passport awaits its first stamp</Text>
                </View>
              )}
            </View>
          </ScrollView>
        </View>

        {/* Footer */}
        <View style={styles.bottomContainer} pointerEvents="box-none">
          {/* Continue button */}
          <Animated.View style={[styles.buttonWrapper, getButtonStyle(3)]}>
            <TouchableOpacity
              style={styles.continueButton}
              onPress={handleContinue}
              activeOpacity={0.9}
            >
              <Text style={styles.continueButtonText}>Save Progress</Text>
            </TouchableOpacity>
          </Animated.View>
        </View>
      </SafeAreaView>

      {/* Share Overlay */}
      <OnboardingShareOverlay
        visible={showShareOverlay}
        context={shareContext}
        onDismiss={handleDismissShare}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.warmCream,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 160, // Extra padding to account for gradient fade
  },
  // Header
  header: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: fonts.playfair.bold,
    fontSize: 28,
    lineHeight: 36,
    color: colors.midnightNavy,
    textAlign: 'center',
    marginBottom: 4,
  },
  headerSubtitle: {
    fontFamily: fonts.openSans.regular,
    fontSize: 16,
    color: colors.stormGray,
    textAlign: 'center',
  },
  // Stamp Section
  stampSection: {
    flex: 1,
    paddingHorizontal: 16,
  },
  stampGrid: {
    width: '100%',
    position: 'relative',
  },
  stampWrapper: {
    position: 'absolute',
  },
  stampImage: {
    width: '100%',
    height: '100%',
  },
  emptyState: {
    paddingVertical: 60,
    alignItems: 'center',
  },
  emptyText: {
    fontFamily: fonts.dawning.regular,
    fontSize: 24,
    color: colors.stormGray,
    textAlign: 'center',
  },
  // Footer
  bottomContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  buttonWrapper: {
    backgroundColor: colors.warmCream,
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 40,
    alignItems: 'center',
  },
  shareButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    paddingVertical: 10,
    paddingHorizontal: 20,
    gap: 8,
    marginBottom: 16,
  },
  shareButtonText: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 14,
    color: colors.midnightNavy,
  },
  continueButton: {
    backgroundColor: colors.sunsetGold,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    paddingHorizontal: 56,
    borderRadius: 100,
    gap: 8,
    minWidth: 260,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  continueButtonText: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 16,
    color: colors.midnightNavy,
  },
});
