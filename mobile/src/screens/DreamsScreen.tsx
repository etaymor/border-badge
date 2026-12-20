import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  Dimensions,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ShareCardOverlay } from '@components/share';
import { CountryCard, ExploreFilterSheet, Snackbar } from '@components/ui';
import { colors } from '@constants/colors';
import { RECOGNITION_GROUPS } from '@constants/regions';
import { fonts } from '@constants/typography';
import { useCountries } from '@hooks/useCountries';
import { useStableCallback } from '@hooks/useStableCallback';
import { useTrips } from '@hooks/useTrips';
import { useAddUserCountry, useRemoveUserCountry, useUserCountries } from '@hooks/useUserCountries';
import type { DreamsStackScreenProps } from '@navigation/types';
import { buildMilestoneContext, type MilestoneContext } from '@utils/milestones';
import {
  DEFAULT_FILTERS,
  hasActiveFilters,
  countActiveFilters,
  type ExploreFilters,
} from '../types/filters';

// Animation timing constants
const AIRPLANE_PULSE_DELAY_MS = 150;
const CARD_EXIT_DURATION_MS = 250;
const CARD_EXIT_TRANSLATE_Y = -20;
const CARD_EXIT_SCALE = 0.95;

type Props = DreamsStackScreenProps<'DreamsHome'>;

interface DreamCountry {
  code: string;
  name: string;
  region: string;
  isWishlisted: boolean;
  hasTrips: boolean;
}

interface SectionHeader {
  type: 'section-header';
  id: string;
  title: string;
}

interface EmptyPlaceholder {
  type: 'placeholder';
  id: string;
}

type ListItem = DreamCountry | SectionHeader | EmptyPlaceholder;

function isSectionHeader(item: ListItem): item is SectionHeader {
  return 'type' in item && item.type === 'section-header';
}

function isPlaceholder(item: ListItem): item is EmptyPlaceholder {
  return 'type' in item && item.type === 'placeholder';
}

interface SnackbarState {
  visible: boolean;
  message: string;
  countryCode?: string;
}

export function DreamsScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { data: userCountries, isLoading: loadingUserCountries } = useUserCountries();
  const { data: countries, isLoading: loadingCountries } = useCountries();
  const { data: trips } = useTrips();
  const addUserCountry = useAddUserCountry();
  const removeUserCountry = useRemoveUserCountry();
  const [searchQuery, setSearchQuery] = useState('');
  // The TextInput stays bound to `searchQuery`; the list derives from the
  // deferred copy so a keystroke renders first and re-filtering runs in a
  // lower-priority pass that the next keystroke can abandon.
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [filters, setFilters] = useState<ExploreFilters>(DEFAULT_FILTERS);
  const [filterSheetVisible, setFilterSheetVisible] = useState(false);

  // Share card state
  const [shareCardVisible, setShareCardVisible] = useState(false);
  const [shareCardContext, setShareCardContext] = useState<MilestoneContext | null>(null);

  // Track if component is mounted to prevent state updates after unmount
  const isMountedRef = useRef(true);
  // Track pending timeouts for cleanup
  const pendingTimeoutsRef = useRef<Set<NodeJS.Timeout>>(new Set());

  useEffect(() => {
    const timeouts = pendingTimeoutsRef.current;
    return () => {
      isMountedRef.current = false;
      // Clear all pending timeouts on unmount
      timeouts.forEach(clearTimeout);
      timeouts.clear();
    };
  }, []);

  // Per-card exit-animation values. The Animated.Values sit at rest (scale=1,
  // opacity=1, translateY=0), so the wrapper can ALWAYS apply the transform
  // without any visual change — which lets us drive the exit animation purely
  // through the native driver without a React re-render of the card.
  const animationValuesRef = useRef(
    new Map<
      string,
      { scale: Animated.Value; opacity: Animated.Value; translateY: Animated.Value }
    >()
  );

  const getAnimationValues = useCallback((code: string) => {
    if (!animationValuesRef.current.has(code)) {
      animationValuesRef.current.set(code, {
        scale: new Animated.Value(1),
        opacity: new Animated.Value(1),
        translateY: new Animated.Value(0),
      });
    }
    return animationValuesRef.current.get(code)!;
  }, []);

  // Set of codes currently mid-exit-animation. Kept in a ref (NOT state) so
  // toggling it does not change `renderItem`'s identity and therefore does not
  // re-render every visible card. It's only read/written inside handlers to
  // dedupe rapid taps on the same card.
  const animatingCardsRef = useRef<Set<string>>(new Set());

  // Cards that finished their exit fade and are waiting for the list to move
  // them. They stay hidden until then (see the layout effect below).
  const awaitingMoveRef = useRef<Set<string>>(new Set());

  const restoreCard = useCallback(
    (code: string) => {
      const { scale, opacity, translateY } = getAnimationValues(code);
      scale.setValue(1);
      opacity.setValue(1);
      translateY.setValue(0);
      awaitingMoveRef.current.delete(code);
      animatingCardsRef.current.delete(code);
    },
    [getAnimationValues]
  );

  // Snackbar state
  const [snackbar, setSnackbar] = useState<SnackbarState>({ visible: false, message: '' });

  // Compute visited and wishlist countries
  const { visitedCountries, wishlistCountries } = useMemo(() => {
    if (!userCountries) return { visitedCountries: [], wishlistCountries: [] };
    return {
      visitedCountries: userCountries.filter((uc) => uc.status === 'visited'),
      wishlistCountries: userCountries.filter((uc) => uc.status === 'wishlist'),
    };
  }, [userCountries]);

  // Code lookups, rebuilt only when their source data changes (not per keystroke)
  const wishlistCodes = useMemo(
    () => new Set(wishlistCountries.map((uc) => uc.country_code)),
    [wishlistCountries]
  );
  const visitedCodes = useMemo(
    () => new Set(visitedCountries.map((uc) => uc.country_code)),
    [visitedCountries]
  );
  const countriesWithTrips = useMemo(
    () => new Set(trips?.map((t) => t.country_code) ?? []),
    [trips]
  );

  // Pre-compute searchable country data (avoids repeated toLowerCase calls
  // during search), sorted by name ONCE. Everything downstream only filters,
  // which preserves this order.
  const searchableCountries = useMemo(() => {
    if (!countries) return [];
    return countries
      .map((c) => ({
        ...c,
        searchName: c.name.toLowerCase(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [countries]);

  // Apply explore filters to countries (excluding status filter since Dreams doesn't use it)
  const filteredCountries = useMemo(() => {
    if (!searchableCountries.length) return [];

    let filtered = searchableCountries;

    // Apply continent filter (OR within category)
    if (filters.continents.length > 0) {
      filtered = filtered.filter((country) => filters.continents.includes(country.region));
    }

    // Apply subregion filter (OR within category)
    if (filters.subregions.length > 0) {
      filtered = filtered.filter(
        (country) => country.subregion && filters.subregions.includes(country.subregion)
      );
    }

    // Apply recognition filter (OR within category)
    if (filters.recognitionGroups.length > 0) {
      const allowedRecognitions = filters.recognitionGroups.flatMap(
        (group) => RECOGNITION_GROUPS[group]
      );
      filtered = filtered.filter(
        (country) =>
          country.recognition &&
          allowedRecognitions.includes(country.recognition as (typeof allowedRecognitions)[number])
      );
    }

    return filtered;
  }, [searchableCountries, filters]);

  // Compute sorted countries: dreams first, then alphabetical, excluding visited.
  // filteredCountries is already in name order, so one partitioning pass keeps
  // both groups sorted without re-sorting per keystroke.
  const sortedCountries = useMemo((): ListItem[] => {
    if (!filteredCountries.length) return [];

    const query = deferredSearchQuery.toLowerCase().trim();
    const wishlistedItems: DreamCountry[] = [];
    const notWishlistedItems: DreamCountry[] = [];

    for (const c of filteredCountries) {
      if (visitedCodes.has(c.code)) continue;
      if (query && !c.searchName.includes(query)) continue;
      const isWishlisted = wishlistCodes.has(c.code);
      (isWishlisted ? wishlistedItems : notWishlistedItems).push({
        code: c.code,
        name: c.name,
        region: c.region,
        isWishlisted,
        hasTrips: countriesWithTrips.has(c.code),
      });
    }

    // Build the list with section headers
    // Each section needs to start on a fresh row, so we pad odd sections with placeholders
    const items: ListItem[] = [...wishlistedItems];

    // If wishlist has odd number, add placeholder to complete the row
    if (wishlistedItems.length > 0 && wishlistedItems.length % 2 === 1) {
      items.push({ type: 'placeholder', id: 'wishlist-placeholder' });
    }

    // Add section header if both sections have items
    if (wishlistedItems.length > 0 && notWishlistedItems.length > 0) {
      // Section header takes full width (paired with placeholder)
      items.push({ type: 'section-header', id: 'section-header', title: 'Rest of the world' });
      items.push({ type: 'placeholder', id: 'header-placeholder' });
    }

    items.push(...notWishlistedItems);

    return items;
  }, [filteredCountries, wishlistCodes, visitedCodes, countriesWithTrips, deferredSearchQuery]);

  const handleCountryPress = useCallback(
    (countryCode: string, countryName: string) => {
      navigation.navigate('CountryDetail', {
        countryId: countryCode,
        countryName: countryName,
        countryCode: countryCode,
      });
    },
    [navigation]
  );

  const handleAddVisited = useCallback(
    (countryCode: string, countryName: string) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      // Calculate milestone context BEFORE mutation
      const context = buildMilestoneContext(countryCode, countries ?? [], userCountries ?? []);

      addUserCountry.mutate(
        { country_code: countryCode, status: 'visited' },
        {
          onError: () => {
            if (!isMountedRef.current) return;
            setSnackbar({
              visible: true,
              message: `Failed to mark ${countryName} as visited`,
            });
          },
        }
      );

      // Show share card overlay
      if (context) {
        setShareCardContext(context);
        setShareCardVisible(true);
      }
    },
    [addUserCountry, countries, userCountries]
  );

  const handleShareCardDismiss = useCallback(() => {
    setShareCardVisible(false);
    setShareCardContext(null);
  }, []);

  const handleToggleWishlist = useCallback(
    (countryCode: string, countryName: string) => {
      const isCurrentlyWishlisted = wishlistCountries.some((uc) => uc.country_code === countryCode);

      if (isCurrentlyWishlisted) {
        // Removing from wishlist - no exit animation needed
        removeUserCountry.mutate(countryCode, {
          onError: () => {
            if (!isMountedRef.current) return;
            setSnackbar({
              visible: true,
              message: `Failed to remove ${countryName} from dreams`,
            });
          },
        });
      } else {
        // Prevent duplicate animation if already animating
        if (animatingCardsRef.current.has(countryCode)) return;

        // Adding to wishlist - animate card exit then add
        const { scale, opacity, translateY } = getAnimationValues(countryCode);
        animatingCardsRef.current.add(countryCode);

        // Short delay to let the airplane pulse animation start first
        const timeoutId = setTimeout(() => {
          pendingTimeoutsRef.current.delete(timeoutId);
          Animated.parallel([
            Animated.timing(scale, {
              toValue: CARD_EXIT_SCALE,
              duration: CARD_EXIT_DURATION_MS,
              useNativeDriver: true,
            }),
            Animated.timing(opacity, {
              toValue: 0,
              duration: CARD_EXIT_DURATION_MS,
              useNativeDriver: true,
            }),
            Animated.timing(translateY, {
              toValue: CARD_EXIT_TRANSLATE_Y,
              duration: CARD_EXIT_DURATION_MS,
              useNativeDriver: true,
            }),
          ]).start(() => {
            // Check if still mounted before updating state
            if (!isMountedRef.current) return;

            // Keep the card hidden until the list has moved it into the dreams
            // section. The optimistic cache write lands asynchronously (onMutate
            // awaits cancelQueries), so resetting here flashed the card back at
            // full opacity in its OLD slot for at least a frame.
            awaitingMoveRef.current.add(countryCode);

            // After animation completes, add to wishlist
            addUserCountry.mutate(
              { country_code: countryCode, status: 'wishlist' },
              {
                onError: () => {
                  if (!isMountedRef.current) return;
                  // The card never moved (or was rolled back): show it again
                  restoreCard(countryCode);
                  setSnackbar({
                    visible: true,
                    message: `Failed to add ${countryName} to dreams`,
                  });
                },
                // Safety net: by now the optimistic write has certainly landed.
                // Covers an Undo whose removal lands in the same batch as the
                // add, which leaves the card in place without a status change.
                onSettled: () => {
                  if (!isMountedRef.current) return;
                  if (awaitingMoveRef.current.has(countryCode)) restoreCard(countryCode);
                },
              }
            );
          });
        }, AIRPLANE_PULSE_DELAY_MS);
        pendingTimeoutsRef.current.add(timeoutId);

        // Show snackbar immediately
        setSnackbar({
          visible: true,
          message: `${countryName} added to your dreams`,
          countryCode,
        });
      }
    },
    [addUserCountry, removeUserCountry, wishlistCountries, getAnimationValues, restoreCard]
  );

  // Once the list reflects a dreamed card's new status it has left its old
  // slot, so restore its values before paint (layout effect) and it appears in
  // place in the dreams section, with no frame at full opacity in the old slot.
  useLayoutEffect(() => {
    awaitingMoveRef.current.forEach((code) => {
      if (wishlistCodes.has(code) || visitedCodes.has(code)) restoreCard(code);
    });
  }, [wishlistCodes, visitedCodes, restoreCard]);

  // Identity-stable wrappers around the handlers above. Each keeps a permanently
  // stable identity while always dispatching to the CURRENT implementation (the
  // wishlist toggle, for instance, closes over `wishlistCountries`). That lets
  // the per-card callbacks below be created once and cached, which is what keeps
  // CountryCard's React.memo holding across parent re-renders.
  const stableCountryPress = useStableCallback(handleCountryPress);
  const stableAddVisited = useStableCallback(handleAddVisited);
  const stableToggleWishlist = useStableCallback(handleToggleWishlist);

  // Per-code, stable, zero-arg callbacks for CountryCard. Created once per code
  // and cached, so a given card receives the SAME onPress/onAddVisited/
  // onToggleWishlist function identities on every render — tapping one card no
  // longer re-renders its siblings.
  const cardCallbacksRef = useRef<
    Map<string, { onPress: () => void; onAddVisited: () => void; onToggleWishlist: () => void }>
  >(new Map());

  const getCardCallbacks = useCallback(
    (code: string, name: string) => {
      const existing = cardCallbacksRef.current.get(code);
      if (existing) return existing;
      const callbacks = {
        onPress: () => stableCountryPress(code, name),
        onAddVisited: () => stableAddVisited(code, name),
        onToggleWishlist: () => stableToggleWishlist(code, name),
      };
      cardCallbacksRef.current.set(code, callbacks);
      return callbacks;
    },
    [stableCountryPress, stableAddVisited, stableToggleWishlist]
  );

  const renderItem = useCallback(
    ({ item }: { item: ListItem }) => {
      if (isPlaceholder(item)) {
        return <View style={styles.placeholder} />;
      }

      if (isSectionHeader(item)) {
        // Calculate width to span both columns plus the gap
        const screenWidth = Dimensions.get('window').width;
        const horizontalPadding = 32; // 16 * 2 from columnWrapper paddingHorizontal
        const gap = 12; // gap between columns
        const cardWidth = (screenWidth - horizontalPadding - gap) / 2;
        const headerWidth = cardWidth * 2 + gap;

        return (
          <View style={[styles.sectionHeaderContainer, { width: headerWidth }]}>
            <Text style={styles.sectionHeaderText}>{item.title}</Text>
          </View>
        );
      }

      const { scale, opacity, translateY } = getAnimationValues(item.code);
      const callbacks = getCardCallbacks(item.code, item.name);

      // Always apply the transform: the Animated.Values rest at scale=1,
      // opacity=1, translateY=0, so an idle card looks identical while the exit
      // animation drives the native driver on the one card being wishlisted.
      // (Previously gated on `animatingCards` state, which re-rendered ALL cards
      // on every toggle.)
      return (
        <Animated.View
          style={[styles.countryCardWrapper, { transform: [{ scale }, { translateY }], opacity }]}
        >
          <CountryCard
            code={item.code}
            name={item.name}
            isVisited={false}
            isWishlisted={item.isWishlisted}
            hasTrips={item.hasTrips}
            onPress={callbacks.onPress}
            onAddVisited={callbacks.onAddVisited}
            onToggleWishlist={callbacks.onToggleWishlist}
          />
        </Animated.View>
      );
    },
    [getAnimationValues, getCardCallbacks]
  );

  const getItemKey = useCallback(
    (item: ListItem) => (isSectionHeader(item) || isPlaceholder(item) ? item.id : item.code),
    []
  );

  const handleExplorePress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setFilterSheetVisible(true);
  }, []);

  const handleCloseFilters = useCallback(() => {
    setFilterSheetVisible(false);
  }, []);

  const handleClearFilters = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setFilters(DEFAULT_FILTERS);
  }, []);

  const activeFilterCount = countActiveFilters(filters) - filters.status.length; // Exclude status from count
  const filtersActive = hasActiveFilters(filters) && activeFilterCount > 0;

  const ListHeader = useMemo(
    () => (
      <>
        {/* Lake Blue Header */}
        <View style={[styles.headerContainer, { paddingTop: insets.top + 16 }]}>
          <Text style={styles.headerTitle}>My Dreams</Text>
        </View>
        {/* Search Row with Liquid Glass */}
        <View style={styles.searchRow}>
          <View style={styles.searchGlassWrapper}>
            <BlurView intensity={60} tint="light" style={styles.searchGlassContainer}>
              <View style={styles.searchInputContainer}>
                <Ionicons
                  name="search"
                  size={18}
                  color={colors.stormGray}
                  style={styles.searchIcon}
                />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Type Country"
                  placeholderTextColor={colors.stormGray}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                />
              </View>
            </BlurView>
          </View>
          <TouchableOpacity
            style={[styles.exploreButton, filtersActive && styles.exploreButtonActive]}
            onPress={handleExplorePress}
            activeOpacity={0.7}
          >
            <Text
              style={[styles.exploreButtonText, filtersActive && styles.exploreButtonTextActive]}
            >
              {filtersActive ? `FILTERS (${activeFilterCount})` : 'EXPLORE'}
            </Text>
          </TouchableOpacity>
        </View>
      </>
    ),
    [searchQuery, insets.top, filtersActive, activeFilterCount, handleExplorePress]
  );

  const ListEmpty = useMemo(
    () => (
      <View style={styles.emptyState}>
        <Text style={styles.emptyIcon}>✨</Text>
        <Text style={styles.emptyTitle}>
          {deferredSearchQuery ? 'No countries found' : 'Start dreaming!'}
        </Text>
        <Text style={styles.emptySubtitle}>
          {deferredSearchQuery
            ? 'Try a different search term'
            : 'Tap the airplane on any country to add it to your dreams'}
        </Text>
      </View>
    ),
    [deferredSearchQuery]
  );

  const handleSnackbarUndo = useCallback(() => {
    if (snackbar.countryCode) {
      removeUserCountry.mutate(snackbar.countryCode);
    }
    setSnackbar({ visible: false, message: '' });
  }, [snackbar.countryCode, removeUserCountry]);

  const handleSnackbarDismiss = useCallback(() => {
    setSnackbar({ visible: false, message: '' });
  }, []);

  const isLoading = loadingUserCountries || loadingCountries;

  if (isLoading) {
    return (
      <View style={styles.container}>
        <View style={[styles.headerContainer, { paddingTop: insets.top + 16 }]}>
          <Text style={styles.headerTitle}>My Dreams</Text>
        </View>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Loading...</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <FlatList
        data={sortedCountries}
        renderItem={renderItem}
        keyExtractor={getItemKey}
        numColumns={2}
        columnWrapperStyle={styles.columnWrapper}
        ListHeaderComponent={ListHeader}
        ListEmptyComponent={ListEmpty}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        removeClippedSubviews={true}
        maxToRenderPerBatch={10}
        windowSize={5}
        initialNumToRender={10}
      />
      <Snackbar
        visible={snackbar.visible}
        message={snackbar.message}
        actionLabel="Undo"
        onAction={handleSnackbarUndo}
        onDismiss={handleSnackbarDismiss}
        duration={3000}
      />
      <ExploreFilterSheet
        visible={filterSheetVisible}
        filters={filters}
        onFiltersChange={setFilters}
        onClose={handleCloseFilters}
        onClearAll={handleClearFilters}
        onApply={handleCloseFilters}
        showStatusSection={false}
      />

      <ShareCardOverlay
        visible={shareCardVisible}
        context={shareCardContext}
        onDismiss={handleShareCardDismiss}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.warmCream,
  },
  // Header
  headerContainer: {
    backgroundColor: colors.lakeBlue,
    paddingBottom: 24,
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: fonts.playfair.bold,
    fontSize: 28,
    color: colors.midnightNavy,
    fontStyle: 'italic',
    letterSpacing: -0.5,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.warmCream,
  },
  loadingText: {
    fontFamily: fonts.openSans.regular,
    fontSize: 16,
    color: colors.stormGray,
  },
  listContent: {
    paddingBottom: 100,
    flexGrow: 1,
  },
  columnWrapper: {
    gap: 12,
    marginBottom: 12,
    paddingHorizontal: 16,
  },
  // Search Row with Liquid Glass
  searchRow: {
    flexDirection: 'row',
    paddingTop: 16,
    paddingBottom: 16,
    paddingHorizontal: 16,
    gap: 16,
    alignItems: 'center',
    backgroundColor: colors.warmCream,
  },
  searchGlassWrapper: {
    flex: 1,
    borderRadius: 24,
    overflow: 'hidden',
    shadowColor: colors.midnightNavy,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 4,
  },
  searchGlassContainer: {
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.7)',
  },
  searchInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.9)',
    backgroundColor: 'rgba(253, 246, 237, 0.5)',
  },
  searchIcon: {
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.openSans.regular,
    fontSize: 16,
    color: colors.midnightNavy,
  },
  exploreButton: {
    paddingHorizontal: 16,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 20,
  },
  exploreButtonActive: {
    backgroundColor: colors.mossGreen,
  },
  exploreButtonText: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 14,
    color: colors.mossGreen,
    letterSpacing: 0.5,
  },
  exploreButtonTextActive: {
    color: colors.cloudWhite,
  },
  // Country Card Wrapper
  countryCardWrapper: {
    flex: 1,
  },
  // Section Header - spans both columns, matches PassportSectionHeader style
  sectionHeaderContainer: {
    marginTop: 12,
    marginBottom: 8,
  },
  sectionHeaderText: {
    fontFamily: fonts.dawning.regular,
    fontSize: 32,
    color: colors.adobeBrick,
  },
  // Placeholder for padding odd sections
  placeholder: {
    flex: 1,
  },
  // Empty State
  emptyState: {
    flex: 1,
    paddingVertical: 80,
    alignItems: 'center',
    paddingHorizontal: 40,
  },
  emptyIcon: {
    fontSize: 64,
    marginBottom: 16,
  },
  emptyTitle: {
    fontFamily: fonts.playfair.bold,
    fontSize: 20,
    color: colors.midnightNavy,
    marginBottom: 8,
  },
  emptySubtitle: {
    fontFamily: fonts.openSans.regular,
    fontSize: 16,
    color: colors.stormGray,
    textAlign: 'center',
    lineHeight: 24,
  },
});
