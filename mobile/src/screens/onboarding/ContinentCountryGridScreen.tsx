import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  FlatList,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import CountryCardTooltipOverlay, {
  type CardMeasurements,
} from '@components/onboarding/CountryCardTooltipOverlay';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
// Calculate row height based on card aspect ratio (3:4) and layout
// Available width = SCREEN_WIDTH - padding(16*2) - gap(12) = 2 cards
// Card width = (SCREEN_WIDTH - 44) / 2
// Card height = cardWidth * (4/3) due to aspectRatio 3/4
// Row height = cardHeight + marginBottom(12)
const CARD_WIDTH = (SCREEN_WIDTH - 44) / 2;
const CARD_HEIGHT = CARD_WIDTH * (4 / 3);
const ROW_HEIGHT = CARD_HEIGHT + 12; // 12px marginBottom

import { CountryCard, GlassBackButton } from '@components/ui';
import { colors } from '@constants/colors';
import { fonts } from '@constants/typography';
import { REGIONS, type Region } from '@constants/regions';
import { useCountriesByRegion } from '@hooks/useCountries';
import { useStaggeredEntrance } from '@hooks/useStaggeredEntrance';
import type { OnboardingStackScreenProps } from '@navigation/types';
import { Analytics } from '@services/analytics';
import {
  useOnboardingStore,
  selectCountryGridTooltipShown,
  selectSelectedCountries,
  selectBucketListCountries,
} from '@stores/onboardingStore';

type Props = OnboardingStackScreenProps<'ContinentCountryGrid'>;

// Type for country pairs (for 2-column rows)
interface CountryPair {
  left: { code: string; name: string };
  right?: { code: string; name: string };
}

// Props for the memoized row component
interface CountryCardRowProps {
  item: CountryPair;
  index: number;
  selectedCountriesSet: Set<string>;
  bucketListCountriesSet: Set<string>;
  onToggleVisited: (code: string) => void;
  onToggleWishlist: (code: string) => void;
  getAnimatedStyle: (index: number) => Animated.WithAnimatedObject<object>;
  firstCardRef?: React.RefObject<View | null>;
}

// Custom comparator for React.memo - only re-render when this row's membership actually changes
function areCountryCardRowPropsEqual(
  prevProps: CountryCardRowProps,
  nextProps: CountryCardRowProps
): boolean {
  // Check stable callback/ref equality first (cheap comparisons)
  if (
    prevProps.onToggleVisited !== nextProps.onToggleVisited ||
    prevProps.onToggleWishlist !== nextProps.onToggleWishlist ||
    prevProps.getAnimatedStyle !== nextProps.getAnimatedStyle ||
    prevProps.firstCardRef !== nextProps.firstCardRef ||
    prevProps.index !== nextProps.index
  ) {
    return false;
  }

  // Check if left country code changed
  const prevLeftCode = prevProps.item.left.code;
  const nextLeftCode = nextProps.item.left.code;
  if (prevLeftCode !== nextLeftCode) {
    return false;
  }

  // Check if right country code changed (or existence changed)
  const prevRightCode = prevProps.item.right?.code;
  const nextRightCode = nextProps.item.right?.code;
  if (prevRightCode !== nextRightCode) {
    return false;
  }

  // Check if left country membership status changed
  const prevLeftVisited = prevProps.selectedCountriesSet.has(prevLeftCode);
  const nextLeftVisited = nextProps.selectedCountriesSet.has(nextLeftCode);
  if (prevLeftVisited !== nextLeftVisited) {
    return false;
  }

  const prevLeftWishlisted = prevProps.bucketListCountriesSet.has(prevLeftCode);
  const nextLeftWishlisted = nextProps.bucketListCountriesSet.has(nextLeftCode);
  if (prevLeftWishlisted !== nextLeftWishlisted) {
    return false;
  }

  // Check if right country membership status changed (if right exists)
  if (prevRightCode && nextRightCode) {
    const prevRightVisited = prevProps.selectedCountriesSet.has(prevRightCode);
    const nextRightVisited = nextProps.selectedCountriesSet.has(nextRightCode);
    if (prevRightVisited !== nextRightVisited) {
      return false;
    }

    const prevRightWishlisted = prevProps.bucketListCountriesSet.has(prevRightCode);
    const nextRightWishlisted = nextProps.bucketListCountriesSet.has(nextRightCode);
    if (prevRightWishlisted !== nextRightWishlisted) {
      return false;
    }
  }

  // All relevant props are equal - skip re-render
  return true;
}

// Memoized row component with custom comparator to prevent re-renders when other rows change
const CountryCardRow = React.memo(function CountryCardRow({
  item,
  index,
  selectedCountriesSet,
  bucketListCountriesSet,
  onToggleVisited,
  onToggleWishlist,
  getAnimatedStyle,
  firstCardRef,
}: CountryCardRowProps) {
  const leftCardIndex = index * 2;
  const rightCardIndex = index * 2 + 1;
  const isFirstCard = index === 0;

  // Memoize callbacks for each card to maintain stable references
  const leftVisitedHandler = useCallback(
    () => onToggleVisited(item.left.code),
    [onToggleVisited, item.left.code]
  );
  const leftWishlistHandler = useCallback(
    () => onToggleWishlist(item.left.code),
    [onToggleWishlist, item.left.code]
  );
  // Note: We intentionally depend on item.right?.code (primitive) instead of item.right (object)
  // to prevent callback recreation when the object reference changes but the code remains the same.
  /* eslint-disable react-hooks/exhaustive-deps */
  const rightVisitedHandler = useCallback(
    () => item.right && onToggleVisited(item.right.code),
    [onToggleVisited, item.right?.code]
  );
  const rightWishlistHandler = useCallback(
    () => item.right && onToggleWishlist(item.right.code),
    [onToggleWishlist, item.right?.code]
  );
  /* eslint-enable react-hooks/exhaustive-deps */

  const leftIsVisited = selectedCountriesSet.has(item.left.code);
  const leftIsWishlisted = bucketListCountriesSet.has(item.left.code);
  const rightIsVisited = item.right ? selectedCountriesSet.has(item.right.code) : false;
  const rightIsWishlisted = item.right ? bucketListCountriesSet.has(item.right.code) : false;

  return (
    <View style={styles.countryRow}>
      <Animated.View style={[styles.countryCardWrapper, getAnimatedStyle(leftCardIndex)]}>
        {isFirstCard ? (
          <View ref={firstCardRef} collapsable={false}>
            <CountryCard
              code={item.left.code}
              name={item.left.name}
              isVisited={leftIsVisited}
              isWishlisted={leftIsWishlisted}
              onPress={leftVisitedHandler}
              onAddVisited={leftVisitedHandler}
              onToggleWishlist={leftWishlistHandler}
            />
          </View>
        ) : (
          <CountryCard
            code={item.left.code}
            name={item.left.name}
            isVisited={leftIsVisited}
            isWishlisted={leftIsWishlisted}
            onPress={leftVisitedHandler}
            onAddVisited={leftVisitedHandler}
            onToggleWishlist={leftWishlistHandler}
          />
        )}
      </Animated.View>
      {item.right ? (
        <Animated.View style={[styles.countryCardWrapper, getAnimatedStyle(rightCardIndex)]}>
          <CountryCard
            code={item.right.code}
            name={item.right.name}
            isVisited={rightIsVisited}
            isWishlisted={rightIsWishlisted}
            onPress={rightVisitedHandler}
            onAddVisited={rightVisitedHandler}
            onToggleWishlist={rightWishlistHandler}
          />
        </Animated.View>
      ) : (
        <View style={styles.countryCardWrapper} />
      )}
    </View>
  );
}, areCountryCardRowPropsEqual);

export function ContinentCountryGridScreen({ navigation, route }: Props) {
  const { region } = route.params;
  // Use region-specific hook for better performance (queries SQLite directly)
  const { data: regionCountries, isLoading } = useCountriesByRegion(region);
  const selectedCountries = useOnboardingStore(selectSelectedCountries);
  const bucketListCountries = useOnboardingStore(selectBucketListCountries);
  const toggleCountry = useOnboardingStore((s) => s.toggleCountry);
  const toggleBucketListCountry = useOnboardingStore((s) => s.toggleBucketListCountry);

  // Tooltip state
  const countryGridTooltipShown = useOnboardingStore(selectCountryGridTooltipShown);
  const setCountryGridTooltipShown = useOnboardingStore((s) => s.setCountryGridTooltipShown);
  const [showTooltip, setShowTooltip] = useState(false);
  const [cardMeasurements, setCardMeasurements] = useState<CardMeasurements | null>(null);
  const firstCardRef = useRef<View>(null);

  // Search state
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<TextInput>(null);

  // Track screen focus to prevent tooltip from showing after navigation
  const isFocusedRef = useRef(true);

  // Dismiss keyboard, close search, and hide tooltip when navigating away
  useEffect(() => {
    const unsubscribeFocus = navigation.addListener('focus', () => {
      isFocusedRef.current = true;
      Keyboard.dismiss();
    });
    const unsubscribeBlur = navigation.addListener('blur', () => {
      isFocusedRef.current = false;
      Keyboard.dismiss();
      setSearchVisible(false);
      setSearchQuery('');
      // Hide tooltip when screen loses focus to prevent it from appearing
      // over other screens (Modal renders at root level)
      setShowTooltip(false);
    });
    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [navigation]);

  // Animation values
  const headerOpacity = useRef(new Animated.Value(0)).current;
  const footerOpacity = useRef(new Animated.Value(0)).current;
  const badgeScale = useRef(new Animated.Value(1)).current;

  // Show tooltip after first card animates in (first time any grid is shown during onboarding)
  const handleFirstCardLanded = useCallback(() => {
    // Only show tooltip when screen is focused to prevent showing over other screens
    // after navigation (e.g., when onboarding store resets and countryGridTooltipShown becomes false)
    if (!countryGridTooltipShown && isFocusedRef.current) {
      // Measure immediately - no delay needed since first card is already visible
      firstCardRef.current?.measureInWindow((x, y, width, height) => {
        if (width > 0 && height > 0) {
          setCardMeasurements({ x, y, width, height });
          setShowTooltip(true);
        }
      });
    }
  }, [countryGridTooltipShown]);

  // Stagger only the above-the-fold cards; cards beyond the cap render at full
  // opacity instantly (getAnimatedStyle returns opacity:1 for out-of-range
  // indices). The count is a constant, NOT min(countries, cap): a count that
  // tracks the data recreates the animation values (and startAnimation) when
  // countries arrive or refetch, which restarted the whole entrance and held
  // the header + cards at opacity 0 after data had already landed. Unused
  // values for regions with fewer than 8 countries cost nothing.
  const STAGGER_ANIMATION_CAP = 8;

  // Staggered entrance animation for country cards (40ms delay for smooth wave)
  const { getAnimatedStyle, startAnimation, resetAnimation } = useStaggeredEntrance({
    itemCount: STAGGER_ANIMATION_CAP,
    staggerDelay: 40,
    autoStart: false, // Started by the entrance effect once data is present
    onFirstComplete: handleFirstCardLanded,
  });

  const handleTooltipComplete = useCallback(() => {
    setShowTooltip(false);
    setCountryGridTooltipShown(true);
  }, [setCountryGridTooltipShown]);

  // Track screen view (fires when region changes)
  useEffect(() => {
    Analytics.viewOnboardingCountries(region);
  }, [region]);

  // Staggered entrance animations. Waits for the countries (cold cache shows
  // the loading view, whose header is not this one) so it plays exactly once,
  // with the cards present; with a warm cache that is the first render.
  useEffect(() => {
    if (isLoading) return;

    // Reset search when region changes
    setSearchVisible(false);
    setSearchQuery('');

    headerOpacity.setValue(0);
    footerOpacity.setValue(0);
    resetAnimation(); // Reset staggered cards

    Animated.sequence([
      Animated.timing(headerOpacity, {
        toValue: 1,
        duration: 300,
        useNativeDriver: true,
      }),
      // Start staggered card animation after header
      Animated.delay(100),
    ]).start(() => {
      startAnimation(); // Begin card-by-card stagger
    });

    // Fade in footer after a delay
    Animated.timing(footerOpacity, {
      toValue: 1,
      duration: 200,
      delay: 500,
      useNativeDriver: true,
    }).start();
  }, [region, isLoading, headerOpacity, footerOpacity, startAnimation, resetAnimation]);

  // Bounce badge when selection count changes
  const prevSelectedCount = useRef(0);
  const selectedInRegion = useMemo(() => {
    return regionCountries.filter((c) => selectedCountries.includes(c.code)).length;
  }, [regionCountries, selectedCountries]);

  const bucketListInRegion = useMemo(() => {
    return regionCountries.filter((c) => bucketListCountries.includes(c.code)).length;
  }, [regionCountries, bucketListCountries]);

  // Convert arrays to Sets for O(1) lookup performance during scroll
  const selectedCountriesSet = useMemo(() => new Set(selectedCountries), [selectedCountries]);
  const bucketListCountriesSet = useMemo(() => new Set(bucketListCountries), [bucketListCountries]);

  // Filter countries based on search query
  const filteredCountries = useMemo(() => {
    if (!searchQuery.trim()) return regionCountries;
    const query = searchQuery.toLowerCase().trim();
    return regionCountries.filter((c) => c.name.toLowerCase().includes(query));
  }, [regionCountries, searchQuery]);

  useEffect(() => {
    if (selectedInRegion !== prevSelectedCount.current && selectedInRegion > 0) {
      Animated.sequence([
        Animated.spring(badgeScale, {
          toValue: 1.2,
          friction: 3,
          tension: 200,
          useNativeDriver: true,
        }),
        Animated.spring(badgeScale, {
          toValue: 1,
          friction: 3,
          useNativeDriver: true,
        }),
      ]).start();
    }
    prevSelectedCount.current = selectedInRegion;
  }, [selectedInRegion, badgeScale]);

  // Pair countries for 2-column layout (use filtered countries)
  const countryPairs: CountryPair[] = useMemo(() => {
    const pairs: CountryPair[] = [];
    for (let i = 0; i < filteredCountries.length; i += 2) {
      pairs.push({
        left: filteredCountries[i],
        right: filteredCountries[i + 1],
      });
    }
    return pairs;
  }, [filteredCountries]);

  const handleSaveAndContinue = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    // Play region completion haptic if user selected countries
    if (selectedInRegion > 0) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }

    // Navigate immediately for snappy UX
    navigateToNext();
  };

  const navigateToNext = () => {
    // Find current region index and move to next
    const currentIndex = REGIONS.indexOf(region as Region);
    const nextIndex = currentIndex + 1;

    if (nextIndex < REGIONS.length) {
      navigation.navigate('ContinentIntro', {
        region: REGIONS[nextIndex],
        regionIndex: nextIndex,
      });
    } else {
      // After Oceania, show Antarctica prompt
      navigation.navigate('AntarcticaPrompt');
    }
  };

  // Throttle haptics to prevent rapid-fire when toggling many countries quickly
  const lastHapticRef = useRef(0);
  const throttledHaptic = useCallback(() => {
    const now = Date.now();
    if (now - lastHapticRef.current > 100) {
      lastHapticRef.current = now;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  }, []);

  const handleToggleVisited = useCallback(
    (code: string) => {
      Keyboard.dismiss();
      throttledHaptic();
      toggleCountry(code);
    },
    [toggleCountry, throttledHaptic]
  );

  const handleToggleWishlist = useCallback(
    (code: string) => {
      Keyboard.dismiss();
      throttledHaptic();
      toggleBucketListCountry(code);
    },
    [toggleBucketListCountry, throttledHaptic]
  );

  const handleSearchToggle = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (searchVisible) {
      Keyboard.dismiss();
      setSearchQuery('');
      setSearchVisible(false);
    } else {
      setSearchVisible(true);
      // Focus the input after state update
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 100);
    }
  }, [searchVisible]);

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
    searchInputRef.current?.focus();
  }, []);

  // FlatList optimization for instant scroll calculations
  const getItemLayout = useCallback(
    (_: ArrayLike<CountryPair> | null | undefined, index: number) => ({
      length: ROW_HEIGHT,
      offset: ROW_HEIGHT * index,
      index,
    }),
    []
  );

  // Render function that delegates to memoized CountryCardRow component
  // This function itself is stable - the memoization happens inside CountryCardRow
  const renderCountryRow = useCallback(
    ({ item, index }: { item: CountryPair; index: number }) => (
      <CountryCardRow
        item={item}
        index={index}
        selectedCountriesSet={selectedCountriesSet}
        bucketListCountriesSet={bucketListCountriesSet}
        onToggleVisited={handleToggleVisited}
        onToggleWishlist={handleToggleWishlist}
        getAnimatedStyle={getAnimatedStyle}
        firstCardRef={index === 0 ? firstCardRef : undefined}
      />
    ),
    [
      selectedCountriesSet,
      bucketListCountriesSet,
      handleToggleVisited,
      handleToggleWishlist,
      getAnimatedStyle,
    ]
  );

  if (isLoading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Loading countries...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <Animated.View style={[styles.header, { opacity: headerOpacity }]}>
        <View style={styles.headerRow}>
          <GlassBackButton onPress={() => navigation.goBack()} />
          <View style={styles.titleRow}>
            <Text style={styles.regionTitle}>{region}</Text>
            {!searchVisible && (
              <TouchableOpacity
                onPress={handleSearchToggle}
                style={styles.searchIconButton}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Search countries"
              >
                <Ionicons name="search" size={22} color={colors.midnightNavy} />
              </TouchableOpacity>
            )}
          </View>
          <View style={styles.badgePlaceholder}>
            {selectedInRegion > 0 && (
              <Animated.View style={[styles.floatingBadge, { transform: [{ scale: badgeScale }] }]}>
                <Text style={styles.floatingBadgeText}>{selectedInRegion}</Text>
              </Animated.View>
            )}
          </View>
        </View>
        <Text style={styles.progressText}>
          {selectedInRegion}/{regionCountries.length} countries visited
          {bucketListInRegion > 0 && `, ${bucketListInRegion} bucket list`}
        </Text>

        {/* Search input */}
        {searchVisible && (
          <View style={styles.searchContainer}>
            <View style={styles.searchInputWrapper}>
              <Ionicons
                name="search"
                size={18}
                color={colors.stormGray}
                style={styles.searchIcon}
              />
              <TextInput
                ref={searchInputRef}
                style={styles.searchInput}
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={`Search ${region}...`}
                placeholderTextColor={colors.stormGray}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
              />
              <TouchableOpacity
                onPress={searchQuery.length > 0 ? handleClearSearch : handleSearchToggle}
                style={styles.clearButton}
                accessibilityRole="button"
                accessibilityLabel={searchQuery.length > 0 ? 'Clear search' : 'Close search'}
              >
                <Ionicons
                  name={searchQuery.length > 0 ? 'close-circle' : 'close'}
                  size={18}
                  color={colors.stormGray}
                />
              </TouchableOpacity>
            </View>
            {searchQuery.length > 0 && (
              <Text style={styles.searchResultsText}>
                {filteredCountries.length} of {regionCountries.length} countries
              </Text>
            )}
          </View>
        )}
      </Animated.View>

      {/* Country grid */}
      <View style={styles.gridContainer}>
        <FlatList
          data={countryPairs}
          renderItem={renderCountryRow}
          keyExtractor={(item) => item.left.code}
          getItemLayout={getItemLayout}
          contentContainerStyle={styles.gridContent}
          showsVerticalScrollIndicator={false}
          removeClippedSubviews={true}
          maxToRenderPerBatch={8}
          initialNumToRender={6}
          windowSize={7}
          updateCellsBatchingPeriod={50}
          testID="country-grid"
        />
      </View>

      {/* Footer */}
      <Animated.View style={[styles.footer, { opacity: footerOpacity }]}>
        <LinearGradient
          colors={['rgba(253, 246, 237, 0)', colors.warmCream]}
          locations={[0, 0.4]}
          style={StyleSheet.absoluteFill}
        />
        <TouchableOpacity
          style={styles.continueButton}
          onPress={handleSaveAndContinue}
          activeOpacity={0.8}
        >
          <Text style={styles.continueButtonText}>Save & Continue</Text>
          <Ionicons name="arrow-forward" size={20} color={colors.midnightNavy} />
        </TouchableOpacity>
      </Animated.View>

      {/* Tooltip overlay for first-time users */}
      <CountryCardTooltipOverlay
        visible={showTooltip}
        cardMeasurements={cardMeasurements}
        onComplete={handleTooltipComplete}
      />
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
  loadingText: {
    fontSize: 16,
    fontFamily: fonts.openSans.regular,
    color: colors.stormGray,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.paperBeige,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchIconButton: {
    padding: 4,
  },
  badgePlaceholder: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  regionTitle: {
    fontSize: 24,
    fontFamily: fonts.playfair.bold,
    color: colors.midnightNavy,
  },
  progressText: {
    fontSize: 14,
    fontFamily: fonts.openSans.regular,
    color: colors.stormGray,
    textAlign: 'center',
    marginTop: 4,
  },
  searchContainer: {
    marginTop: 12,
  },
  searchInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.midnightNavyLight,
    borderRadius: 20,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    fontFamily: fonts.openSans.regular,
    color: colors.midnightNavy,
    paddingVertical: 10,
  },
  clearButton: {
    padding: 4,
  },
  searchResultsText: {
    fontSize: 12,
    fontFamily: fonts.openSans.regular,
    color: colors.stormGray,
    textAlign: 'center',
    marginTop: 8,
  },
  floatingBadge: {
    backgroundColor: colors.mossGreen,
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: colors.midnightNavy,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  floatingBadgeText: {
    color: colors.white,
    fontSize: 16,
    fontFamily: fonts.openSans.bold,
  },
  gridContainer: {
    flex: 1,
  },
  gridContent: {
    padding: 16,
    paddingBottom: 180,
  },
  countryRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  countryCardWrapper: {
    flex: 1,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 40,
  },
  continueButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.sunsetGold,
    paddingVertical: 16,
    borderRadius: 9999,
    gap: 8,
  },
  continueButtonText: {
    fontSize: 18,
    fontFamily: fonts.openSans.semiBold,
    color: colors.midnightNavy,
  },
});
