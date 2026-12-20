/**
 * PhotoTripCard - Card for displaying a photo-discovered trip.
 *
 * Features:
 * - Photo preview grid with thumbnails
 * - Country flag and name
 * - Date range display
 * - Spring press animation
 * - Staggered fade-in entrance animation (first screenful only)
 * - Expandable inline trip selector (FlashList re-measures; no LayoutAnimation)
 */

import { useCallback, useEffect } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRecyclingState } from '@shopify/flash-list';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { InlineTripSelector } from '@components/share/InlineTripSelector';
import type { TripCandidateDisplay } from '@services/photoImport';
import { useCountryByCode } from '@hooks/useCountries';
import { colors } from '@constants/colors';
import { fonts } from '@constants/typography';
import { getFlagEmoji } from '@utils/flags';
import { PhotoThumbnail } from './PhotoThumbnail';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * Only the first screenful staggers in. A cell mounted later while scrolling
 * (high index) would otherwise sit at opacity 0 for index * 50ms.
 */
const STAGGERED_ENTRANCE_MAX_INDEX = 6;
const ENTRANCE_STAGGER_MS = 50;

export interface PhotoTripCardProps {
  candidate: TripCandidateDisplay;
  /** Called when trip is selected */
  onSelectTrip: (candidate: TripCandidateDisplay, tripId: string) => Promise<void>;
  /** Called when a new trip is created */
  onCreateTrip: (name: string, countryCode: string) => Promise<string>;
  /** Index for staggered animation */
  index: number;
  /** Pre-selected trip ID for auto-proceed (optional) */
  selectedTripId?: string | null;
  /** Whether suggestions are being loaded (optional) */
  isLoadingSuggestions?: boolean;
}

/**
 * Format date range for display
 */
const formatDateRange = (start: Date, end: Date) => {
  const startStr = start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const endStr = end.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return `${startStr} - ${endStr}`;
};

export function PhotoTripCard({
  candidate,
  onSelectTrip,
  onCreateTrip,
  index,
  selectedTripId,
  isLoadingSuggestions = false,
}: PhotoTripCardProps) {
  const { data: country } = useCountryByCode(candidate.countryCode);
  const reducedMotion = useReducedMotion();
  const flag = getFlagEmoji(candidate.countryCode);
  const countryName = country?.name ?? candidate.countryCode;
  const photoCount = candidate.photoCount;
  // We display up to 3 images in the masonry layout (1 big, 2 small)
  const previewUris = candidate.previewUris.slice(0, 3);
  const previewAssetIds = candidate.previewAssetIds.slice(0, 3);

  const staggerEntrance = !reducedMotion && index < STAGGERED_ENTRANCE_MAX_INDEX;

  // Animation values
  const scale = useSharedValue(1);
  // Cells past the first screenful start fully visible
  const entranceProgress = useSharedValue(staggerEntrance ? 0 : 1);

  // Per-trip state. FlashList v2 recycles this component instance for other
  // trips (keyExtractor is not the React key), so plain useState would carry
  // one trip's expanded selector / pending selection over to another.
  // useRecyclingState resets when the trip id changes, and its setter asks
  // FlashList to re-measure the cell (so expanding needs no LayoutAnimation).
  const [isExpanded, setIsExpanded] = useRecyclingState(false, [candidate.id]);
  const [isCreatingTrip, setIsCreatingTrip] = useRecyclingState(false, [candidate.id]);
  const [pendingTripId, setPendingTripId] = useRecyclingState<string | null>(null, [candidate.id]);
  const [isSelectingTrip, setIsSelectingTrip] = useRecyclingState(false, [candidate.id]);

  // Staggered entrance animation (first screenful only)
  useEffect(() => {
    if (!staggerEntrance) {
      entranceProgress.value = 1;
      return;
    }
    entranceProgress.value = withDelay(
      index * ENTRANCE_STAGGER_MS,
      withTiming(1, { duration: 300, easing: Easing.out(Easing.cubic) })
    );
  }, [index, staggerEntrance, entranceProgress]);

  // Entrance animation style
  const entranceStyle = useAnimatedStyle(() => ({
    opacity: entranceProgress.value,
    transform: [{ translateY: interpolate(entranceProgress.value, [0, 1], [16, 0]) }],
  }));

  // Press animation style
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = useCallback(() => {
    if (!reducedMotion) {
      scale.value = withSpring(0.97, { damping: 15, stiffness: 400 });
    }
  }, [reducedMotion, scale]);

  const handlePressOut = useCallback(() => {
    if (!reducedMotion) {
      scale.value = withSpring(1, { damping: 15, stiffness: 400 });
    }
  }, [reducedMotion, scale]);

  const handleCardPress = useCallback(() => {
    // If a trip is already selected, auto-proceed
    if (selectedTripId) {
      setIsSelectingTrip(true);
      onSelectTrip(candidate, selectedTripId).finally(() => {
        setIsSelectingTrip(false);
      });
      return;
    }

    // Otherwise toggle expansion. No LayoutAnimation: animating a FlashList
    // cell's height fights its own re-layout; the setter triggers a re-measure.
    setIsExpanded((expanded) => !expanded);
  }, [selectedTripId, candidate, onSelectTrip, setIsExpanded, setIsSelectingTrip]);

  const handleTripSelect = useCallback(
    async (tripId: string) => {
      setPendingTripId(tripId);
      setIsSelectingTrip(true);
      try {
        await onSelectTrip(candidate, tripId);
      } finally {
        setIsSelectingTrip(false);
      }
    },
    [candidate, onSelectTrip, setPendingTripId, setIsSelectingTrip]
  );

  const handleCreateTrip = useCallback(
    async (name: string, countryCode: string): Promise<string> => {
      setIsCreatingTrip(true);
      try {
        const tripId = await onCreateTrip(name, countryCode);
        setPendingTripId(tripId);
        setIsSelectingTrip(true);
        await onSelectTrip(candidate, tripId);
        return tripId;
      } finally {
        setIsCreatingTrip(false);
        setIsSelectingTrip(false);
      }
    },
    [candidate, onCreateTrip, onSelectTrip, setIsCreatingTrip, setPendingTripId, setIsSelectingTrip]
  );

  const isLoading = isSelectingTrip || isLoadingSuggestions;

  return (
    <Animated.View style={[styles.cardContainer, entranceStyle]}>
      <AnimatedPressable
        style={[styles.card, pressStyle]}
        onPress={handleCardPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={isLoading}
      >
        {/* Masonry Photo Layout */}
        <View style={styles.photosGrid}>
          {/* Left Column - Large Image */}
          <View style={styles.leftColumn}>
            <PhotoThumbnail
              uri={previewUris[0]}
              assetId={previewAssetIds[0]}
              style={styles.imageFull}
              contentFit="cover"
              transition={200}
            />
          </View>

          {/* Right Column - Stacked Images */}
          <View style={styles.rightColumn}>
            <View style={styles.rightImageContainer}>
              <PhotoThumbnail
                uri={previewUris[1]}
                assetId={previewAssetIds[1]}
                style={styles.imageFull}
                contentFit="cover"
                transition={200}
              />
            </View>
            <View style={styles.rightImageContainer}>
              <PhotoThumbnail
                uri={previewUris[2]}
                assetId={previewAssetIds[2]}
                style={styles.imageFull}
                contentFit="cover"
                transition={200}
              />
              {/* Overlay for remaining photos */}
              {photoCount > 3 && (
                <View style={styles.morePhotosOverlay}>
                  <Text style={styles.morePhotosText}>+{photoCount - 3}</Text>
                </View>
              )}
            </View>
          </View>
        </View>

        {/* Trip info */}
        <View style={styles.infoRow}>
          <Text style={styles.flag}>{flag}</Text>
          <View style={styles.details}>
            <Text style={styles.countryName} numberOfLines={1}>
              {countryName}
            </Text>
            <Text style={styles.dateRange}>
              {formatDateRange(candidate.dateRange.start, candidate.dateRange.end)}
            </Text>
          </View>
          {isLoading ? (
            <ActivityIndicator size="small" color={colors.sunsetGold} />
          ) : (
            <Ionicons
              name={isExpanded ? 'chevron-down' : 'chevron-forward'}
              size={20}
              color={colors.textSecondary}
              style={styles.chevron}
            />
          )}
        </View>
        {/* Expanded trip selector - inside card for seamless background */}
        {isExpanded && !selectedTripId && (
          <View style={styles.expandedSection}>
            <Text style={styles.selectorLabel}>SELECT OR CREATE A TRIP</Text>
            <InlineTripSelector
              selectedTripId={pendingTripId}
              onSelectTrip={handleTripSelect}
              countryCode={candidate.countryCode}
              onCreateTrip={handleCreateTrip}
              isCreatingTrip={isCreatingTrip}
              isSelectingTrip={isSelectingTrip}
            />
          </View>
        )}
      </AnimatedPressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cardContainer: {
    marginBottom: 20,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: 20,
    overflow: 'hidden',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 8,
  },
  photosGrid: {
    flexDirection: 'row',
    height: 160,
    gap: 2,
  },
  leftColumn: {
    flex: 1.5,
    height: '100%',
  },
  rightColumn: {
    flex: 1,
    height: '100%',
    gap: 2,
  },
  rightImageContainer: {
    flex: 1,
    position: 'relative',
  },
  imageFull: {
    width: '100%',
    height: '100%',
  },
  morePhotosOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  morePhotosText: {
    fontFamily: fonts.openSans.bold,
    fontSize: 18,
    color: colors.white,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 16,
    paddingTop: 16, // Added gap between photos and text
  },
  flag: {
    fontSize: 36,
    marginRight: 16,
  },
  details: {
    flex: 1,
    justifyContent: 'center',
  },
  countryName: {
    fontFamily: fonts.playfair.bold,
    fontSize: 22, // Larger
    color: colors.midnightNavy,
    marginBottom: 4,
  },
  dateRange: {
    fontFamily: fonts.openSans.regular,
    fontSize: 14, // Smaller
    color: colors.textSecondary, // Gray
  },
  chevron: {
    marginLeft: 8,
  },
  expandedSection: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  selectorLabel: {
    fontFamily: fonts.oswald.medium,
    fontSize: 12,
    color: colors.midnightNavy,
    marginBottom: 12,
    letterSpacing: 1.5,
    opacity: 0.7,
    textTransform: 'uppercase',
  },
});
