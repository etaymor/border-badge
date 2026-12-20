import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Alert, Animated, FlatList } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';

import {
  CountryRow,
  GuessWhereCard,
  PassportEmptyState,
  PassportListHeader,
  PassportSectionHeader,
  PhotoSyncCard,
  StampRow,
} from '@components/passport';
import { ExploreFilterSheet, PassportSkeleton } from '@components/ui';
import {
  ClipboardPasteModal,
  OnboardingShareOverlay,
  ShareCardOverlay,
  type OnboardingShareContext,
} from '@components/share';
import { ShareExtensionTutorialSheet } from '@components/share/ShareExtensionTutorialSheet';
import { ClipboardEnableModal } from '@screens/profile/components/ClipboardEnableModal';
import { useSettingsStore, selectClipboardDetectionEnabled } from '@stores/settingsStore';
import type { DetectedClipboardUrl } from '@hooks/useClipboardListener';
import { useHasInitialImport } from '@hooks/useHasInitialImport';
import { useMyQuizzes } from '@hooks/useQuizzes';
import { usePassportData } from '@hooks/usePassportData';
import { Analytics } from '@services/analytics';
import { usePassportAnimations } from '@hooks/usePassportAnimations';
import { buildMilestoneContext, type MilestoneContext } from '@utils/milestones';
import type { PassportStackScreenProps } from '@navigation/types';
import { styles } from './passportStyles';
import type { CountryDisplayItem, ListItem, UnvisitedCountry } from './passportTypes';

type Props = PassportStackScreenProps<'PassportHome'>;

export function PassportScreen({ navigation }: Props) {
  // Data hook
  const data = usePassportData();
  const {
    isLoading,
    stats,
    hasPassportShareContext,
    getPassportShareContext,
    flatListData,
    searchQuery,
    setSearchQuery,
    filters,
    setFilters,
    filterSheetVisible,
    setFilterSheetVisible,
    filtersActive,
    activeFilterCount,
    trackingPreference,
    addUserCountry,
    removeUserCountry,
    wishlistCountries,
    countries,
    userCountries,
  } = data;

  // Animation hook
  const animations = usePassportAnimations(isLoading);
  const {
    fadeAnim,
    viewabilityConfig,
    getRowAnimationValues,
    handleViewableItemsChanged,
    getItemKey,
  } = animations;

  // Guess Where is built out of the user's own photos, so the slot below the
  // stats grid sells photo sync until the camera roll has been scanned once.
  // Existing challenges override that: the watermark is device-local, so after
  // a reinstall (or on a second device) a user with challenges would otherwise
  // lose their only home entry point to them.
  const {
    hasInitialImport,
    isLoading: importStateLoading,
    isError: importStateError,
    refresh,
  } = useHasInitialImport();
  const { data: quizzes } = useMyQuizzes();
  const quizCount = quizzes?.length ?? 0;
  const showGuessWhere = hasInitialImport || quizCount > 0;

  // Which of the two swappable cards the slot actually rendered. Gated on the
  // same condition the slot is (the screen holds both back until the watermark
  // resolves, so neither flashes), and fired once per mount rather than from
  // useFocusEffect - this is a tab, and focus would re-count on every switch.
  const cardShownRef = useRef(false);
  useEffect(() => {
    if (cardShownRef.current || importStateLoading) return;
    cardShownRef.current = true;
    Analytics.passportEntryCardShown({
      card: showGuessWhere ? 'guess_where' : 'photo_sync',
      hasQuizzes: quizCount > 0,
      quizCount,
      hasInitialImport,
      watermarkUnreadable: importStateError,
    });
  }, [importStateLoading, showGuessWhere, quizCount, hasInitialImport, importStateError]);

  // No AppState focus manager is wired up, so re-read the watermark to pick up
  // an import that completed while this screen was away. Only while the sync
  // card is up: once it has flipped it never flips back, and invalidating on
  // every focus would defeat the hook's own staleTime.
  useFocusEffect(
    useCallback(() => {
      if (!showGuessWhere) refresh();
    }, [showGuessWhere, refresh])
  );

  // Clipboard detection setting
  const clipboardDetectionEnabled = useSettingsStore(selectClipboardDetectionEnabled);

  // Share card state
  const [shareCardVisible, setShareCardVisible] = useState(false);
  const [shareCardContext, setShareCardContext] = useState<MilestoneContext | null>(null);
  const [passportShareVisible, setPassportShareVisible] = useState(false);
  // Resolved share context, built lazily only when the overlay is opened.
  const [passportShareContext, setPassportShareContext] = useState<OnboardingShareContext | null>(
    null
  );

  // Paste modal state
  const [pasteModalVisible, setPasteModalVisible] = useState(false);
  const [enableModalVisible, setEnableModalVisible] = useState(false);
  const [tutorialSheetVisible, setTutorialSheetVisible] = useState(false);

  // Settings store actions
  const setClipboardDetectionEnabled = useSettingsStore((s) => s.setClipboardDetectionEnabled);
  const dismissShareExtensionTutorial = useSettingsStore((s) => s.dismissShareExtensionTutorial);

  // Handlers
  const handleCountryPress = useCallback(
    (item: CountryDisplayItem) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      navigation.navigate('CountryDetail', {
        countryId: item.code,
        countryName: item.name,
        countryCode: item.code,
      });
    },
    [navigation]
  );

  const handleUnvisitedCountryPress = useCallback(
    (country: UnvisitedCountry) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      navigation.navigate('CountryDetail', {
        countryId: country.code,
        countryName: country.name,
        countryCode: country.code,
      });
    },
    [navigation]
  );

  const handleAddVisited = useCallback(
    (countryCode: string) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      const context = buildMilestoneContext(countryCode, countries ?? [], userCountries ?? []);

      addUserCountry.mutate(
        { country_code: countryCode, status: 'visited' },
        {
          onSuccess: () => {
            if (context) {
              setShareCardContext(context);
              setShareCardVisible(true);
            }
          },
        }
      );
    },
    [addUserCountry, countries, userCountries]
  );

  const handleShareCardDismiss = useCallback(() => {
    setShareCardVisible(false);
    setShareCardContext(null);
  }, []);

  const handlePassportShare = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    // Build the (expensive) share context lazily, only now that the user is
    // actually opening the share overlay.
    setPassportShareContext(getPassportShareContext());
    setPassportShareVisible(true);
  }, [getPassportShareContext]);

  const handlePassportShareDismiss = useCallback(() => {
    setPassportShareVisible(false);
  }, []);

  const handleToggleWishlist = useCallback(
    (countryCode: string) => {
      Haptics.selectionAsync();
      const isCurrentlyWishlisted = wishlistCountries.some((uc) => uc.country_code === countryCode);

      if (isCurrentlyWishlisted) {
        removeUserCountry.mutate(countryCode);
      } else {
        addUserCountry.mutate({ country_code: countryCode, status: 'wishlist' });
      }
    },
    [addUserCountry, removeUserCountry, wishlistCountries]
  );

  const handleExplorePress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setFilterSheetVisible(true);
  }, [setFilterSheetVisible]);

  const handleProfilePress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    navigation.navigate('ProfileSettings');
  }, [navigation]);

  const handleOpenGuessWhereIntro = useCallback(() => {
    navigation.navigate('GuessWhereIntro', { entryPoint: 'passport_card' });
  }, [navigation]);

  const handleOpenChallenges = useCallback(() => {
    navigation.navigate('MyQuizzes', { entryPoint: 'passport_card' });
  }, [navigation]);

  const handleOpenPhotoImport = useCallback(() => {
    navigation.navigate('PhotoImport', { autoStart: true });
  }, [navigation]);

  const handlePastePress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPasteModalVisible(true);
  }, []);

  const handlePasteModalClose = useCallback(() => {
    setPasteModalVisible(false);
  }, []);

  const handlePasteDetect = useCallback(
    (detected: DetectedClipboardUrl) => {
      setPasteModalVisible(false);
      // Navigate to ShareCapture with the detected URL
      navigation.navigate('ShareCapture', {
        url: detected.url,
        source: 'clipboard',
      });
    },
    [navigation]
  );

  const handlePasteInvalid = useCallback(() => {
    Alert.alert(
      'No Link Found',
      'No TikTok or Instagram link was found in your clipboard. Copy a link and try again.',
      [{ text: 'OK' }]
    );
  }, []);

  const handleEnableAutoDetect = useCallback(() => {
    setEnableModalVisible(true);
  }, []);

  const handleEnableModalClose = useCallback(() => {
    setEnableModalVisible(false);
  }, []);

  const handleShowTutorial = useCallback(() => {
    setTutorialSheetVisible(true);
  }, []);

  const handleCloseTutorial = useCallback(() => {
    setTutorialSheetVisible(false);
    dismissShareExtensionTutorial();
  }, [dismissShareExtensionTutorial]);

  const handleEnableClipboardDetection = useCallback(() => {
    setClipboardDetectionEnabled(true);
  }, [setClipboardDetectionEnabled]);

  const handleCloseFilters = useCallback(() => {
    setFilterSheetVisible(false);
  }, [setFilterSheetVisible]);

  const handleClearFilters = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setFilters({
      status: [],
      continents: [],
      subregions: [],
      recognitionGroups: [],
    });
  }, [setFilters]);

  // Render functions
  const renderStampRow = useCallback(
    (stamps: CountryDisplayItem[], rowKey: string) => {
      const animValues = getRowAnimationValues(rowKey, stamps.length);
      return (
        <StampRow stamps={stamps} animValues={animValues} onCountryPress={handleCountryPress} />
      );
    },
    [getRowAnimationValues, handleCountryPress]
  );

  const renderUnvisitedRow = useCallback(
    (countries: UnvisitedCountry[], rowKey: string) => {
      const animValues = getRowAnimationValues(rowKey, countries.length);
      return (
        <CountryRow
          countries={countries}
          animValues={animValues}
          onCountryPress={handleUnvisitedCountryPress}
          onAddVisited={handleAddVisited}
          onToggleWishlist={handleToggleWishlist}
        />
      );
    },
    [getRowAnimationValues, handleUnvisitedCountryPress, handleAddVisited, handleToggleWishlist]
  );

  const renderItem = useCallback(
    ({ item }: { item: ListItem }) => {
      switch (item.type) {
        case 'section-header':
          return (
            <PassportSectionHeader
              title={item.title}
              showShareButton={item.key === 'header-visited' && hasPassportShareContext}
              onSharePress={handlePassportShare}
              variant={
                item.key === 'header-visited'
                  ? 'visited'
                  : item.key === 'header-explore'
                    ? 'explore'
                    : 'default'
              }
            />
          );
        case 'stamp-row':
          return renderStampRow(item.data, item.key);
        case 'unvisited-row':
          return renderUnvisitedRow(item.data, item.key);
        case 'empty-state':
          return <PassportEmptyState />;
        default:
          return null;
      }
    },
    [renderStampRow, renderUnvisitedRow, hasPassportShareContext, handlePassportShare]
  );

  // Show paste button when clipboard detection is disabled (iOS only)
  const showPasteButton = !clipboardDetectionEnabled;

  // List header
  // Guess Where lives on the home surface (Q3), above the country search. It
  // stays put while the user searches: it sits ABOVE the search field, so
  // removing it on the first keystroke yanked the field (and the caret) ~64pt
  // up under the user's thumb.
  const ListHeader = useMemo(
    () => (
      <PassportListHeader
        stats={stats}
        searchQuery={searchQuery}
        isLoading={isLoading}
        filtersActive={filtersActive}
        activeFilterCount={activeFilterCount}
        onSearchChange={setSearchQuery}
        onExplorePress={handleExplorePress}
        onProfilePress={handleProfilePress}
        onPastePress={handlePastePress}
        showPasteButton={showPasteButton}
        guessWhereSlot={
          // Nothing renders until the watermark resolves, so the wrong card
          // never flashes at the user this branch exists for.
          importStateLoading ? null : showGuessWhere ? (
            <GuessWhereCard
              onOpenIntro={handleOpenGuessWhereIntro}
              onOpenChallenges={handleOpenChallenges}
            />
          ) : (
            <PhotoSyncCard onPress={handleOpenPhotoImport} />
          )
        }
      />
    ),
    [
      stats,
      searchQuery,
      isLoading,
      filtersActive,
      activeFilterCount,
      setSearchQuery,
      handleExplorePress,
      handleProfilePress,
      handlePastePress,
      showPasteButton,
      handleOpenGuessWhereIntro,
      handleOpenChallenges,
      handleOpenPhotoImport,
      showGuessWhere,
      importStateLoading,
    ]
  );

  if (isLoading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
        <PassportSkeleton />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Animated.View style={[styles.animatedContainer, { opacity: fadeAnim }]}>
        <FlatList
          data={flatListData}
          renderItem={renderItem}
          keyExtractor={getItemKey}
          // No getItemLayout on purpose. VirtualizedList compares getItemLayout
          // offsets to the raw scroll offset and never adds the header length,
          // so they must include this variable-height ListHeaderComponent (and
          // exact script-font section header heights). Fixed per-type heights
          // starting at 0 shifted the render window and viewability by the
          // header height, leaving blank rows on fast flings. Measured cells
          // (onLayout) are exact and cheap at <=~120 rows.
          ListHeaderComponent={ListHeader}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          removeClippedSubviews={true}
          maxToRenderPerBatch={10}
          windowSize={5}
          initialNumToRender={10}
          updateCellsBatchingPeriod={50}
          onViewableItemsChanged={handleViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
        />
      </Animated.View>

      <ExploreFilterSheet
        visible={filterSheetVisible}
        filters={filters}
        onFiltersChange={setFilters}
        onClose={handleCloseFilters}
        onClearAll={handleClearFilters}
        onApply={handleCloseFilters}
        trackingPreference={trackingPreference}
      />

      <ShareCardOverlay
        visible={shareCardVisible}
        context={shareCardContext}
        onDismiss={handleShareCardDismiss}
      />

      <OnboardingShareOverlay
        visible={passportShareVisible}
        context={passportShareContext}
        onDismiss={handlePassportShareDismiss}
      />

      <ClipboardPasteModal
        visible={pasteModalVisible}
        onClose={handlePasteModalClose}
        onDetect={handlePasteDetect}
        onInvalidContent={handlePasteInvalid}
        onEnableAutoDetect={handleEnableAutoDetect}
        onShowTutorial={handleShowTutorial}
      />

      <ClipboardEnableModal
        visible={enableModalVisible}
        onClose={handleEnableModalClose}
        onEnable={handleEnableClipboardDetection}
      />

      {/* Mounted only while open: it creates a video player for a 1.2MB mp4 on
          mount. Its close animation finishes before onClose flips this flag. */}
      {tutorialSheetVisible && (
        <ShareExtensionTutorialSheet visible onClose={handleCloseTutorial} />
      )}
    </SafeAreaView>
  );
}
