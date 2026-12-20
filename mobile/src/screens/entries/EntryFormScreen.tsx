import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  KeyboardAvoidingView,
  LayoutAnimation,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';

// Enable LayoutAnimation on Android
if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

import type { TripsStackScreenProps, EntryType } from '@navigation/types';
import {
  useCreateEntry,
  useUpdateEntry,
  useDeleteEntry,
  useEntry,
  entriesQueryOptions,
  CreateEntryInput,
  PlaceInput,
} from '@hooks/useEntries';
import { useTrip } from '@hooks/useTrips';
import { CategorySelector } from '@components/entries';
import { NearbyPhotoSuggestions } from '@components/entries/NearbyPhotoSuggestions';
import { SmartLinkDisplay } from '@components/entries/SmartLinkDisplay';
import { EntryMediaGallery } from '@components/media';
import type { EntryMediaGalleryRef } from '@components/media';
import { PlacesAutocomplete, SelectedPlace } from '@components/places';
import { GlassBackButton, GlassInput, Button } from '@components/ui';
import { colors } from '@constants/colors';
import { fonts } from '@constants/typography';
import { useNearbyPhotos } from '@hooks/useNearbyPhotos';
import { usePremiumGate } from '@hooks/usePremiumGate';
import { MAX_PHOTOS_PER_ENTRY } from '@services/mediaUpload';
import { fetchOpenGraphTitle } from '@utils/openGraph';
import type { CachedPhoto } from '@services/photoImport/types';
import { resolveLoadableUri } from '@services/photoImport/resolveLoadableUri';
import { logger } from '@utils/logger';

type Props = TripsStackScreenProps<'EntryForm'>;

export function EntryFormScreen({ route, navigation }: Props) {
  const {
    tripId,
    entryId,
    entryType: initialEntryType,
    prefillPlace,
    prefillPhotos,
  } = route.params;
  const isEditing = !!entryId;
  const insets = useSafeAreaInsets();

  // EntryForm is only registered in TripsNavigator, so when reached via
  // Passport → Trips → TripDetail → EntryForm the recursive tab-bar hider in
  // MainTabNavigator does not catch it (TripForm works because it is also
  // registered one level shallower in PassportNavigator). Hide imperatively.
  useFocusEffect(
    useCallback(() => {
      const tabNav = navigation.getParent()?.getParent();
      tabNav?.setOptions({ tabBarStyle: { display: 'none' } });
      return () => {
        tabNav?.setOptions({ tabBarStyle: undefined });
      };
    }, [navigation])
  );

  // Refs
  const scrollViewRef = useRef<ScrollView>(null);
  const mediaGalleryRef = useRef<EntryMediaGalleryRef>(null);

  // Animations - start at final state if editing to avoid flash
  const formFadeAnim = useRef(new Animated.Value(isEditing ? 1 : 0)).current;
  const formSlideAnim = useRef(new Animated.Value(isEditing ? 0 : 30)).current;

  // Fetch existing entry data for editing
  const { data: existingEntry, isLoading: isLoadingEntry } = useEntry(entryId ?? '');
  // Fetch trip to get country code for scoping place search
  const { data: trip } = useTrip(tripId);
  // The free-tier entries-per-trip count is resolved lazily at submit (see
  // getTripEntryCount) rather than by subscribing to the trip's full entry list
  // here, which fired a non-paginated fetch during the push for every user.
  const queryClient = useQueryClient();
  const createEntry = useCreateEntry();
  const updateEntry = useUpdateEntry();
  const deleteEntry = useDeleteEntry();

  // Premium gating for entry limits
  const { isPremium, showPaywallIfNeeded } = usePremiumGate();

  // Current entry count for the free-tier gate. Cache-first (fetchQuery honours
  // the entries staleTime, and create/delete invalidate the key), so this is a
  // network round trip only when the cache is cold or stale. Fails open to 0,
  // matching the previous behaviour when the list had not loaded.
  const getTripEntryCount = useCallback(async (): Promise<number> => {
    try {
      const entries = await queryClient.fetchQuery(entriesQueryOptions(tripId));
      return entries.length;
    } catch (error) {
      logger.warn('[EntryForm] Could not load entry count for free-tier gate', error);
      return 0;
    }
  }, [queryClient, tripId]);

  // Form state
  const [entryType, setEntryType] = useState<EntryType | null>(initialEntryType ?? null);
  const [hasSelectedType, setHasSelectedType] = useState(!!initialEntryType || isEditing);
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [linkTitle, setLinkTitle] = useState<string | null>(null);
  const linkDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notes, setNotes] = useState('');
  const [selectedPlace, setSelectedPlace] = useState<SelectedPlace | null>(null);
  const [pendingMediaIds, setPendingMediaIds] = useState<string[]>([]);
  const [photoCount, setPhotoCount] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Nearby photo suggestions
  const {
    photos: nearbyPhotos,
    isLoading: nearbyPhotosLoading,
    cacheExists,
  } = useNearbyPhotos(selectedPlace);
  const [addedNearbyPhotoIds, setAddedNearbyPhotoIds] = useState<Set<string>>(new Set());

  // Reset added photo tracking whenever the selected place changes
  useEffect(() => {
    setAddedNearbyPhotoIds(new Set());
  }, [selectedPlace]);

  const handleAddNearbyPhoto = useCallback(async (photo: CachedPhoto) => {
    let uri = photo.uri;
    // ph:// and assets-library:// URIs can't be read by ExpoFile. Resolve to
    // a file:// URI via the shared resolver (downloads from iCloud if needed).
    if (
      uri.startsWith('ph://') ||
      uri.startsWith('ph-upload://') ||
      uri.startsWith('assets-library://')
    ) {
      const resolved = await resolveLoadableUri(photo.id);
      if (!resolved) {
        logger.error('Failed to resolve nearby photo URI for asset', photo.id);
        return;
      }
      uri = resolved;
    }
    mediaGalleryRef.current?.addPhotos([uri]);
    setAddedNearbyPhotoIds((prev) => new Set(prev).add(photo.id));
  }, []);

  // Animate form appearance when type is selected
  useEffect(() => {
    if (hasSelectedType) {
      Animated.parallel([
        Animated.timing(formFadeAnim, {
          toValue: 1,
          duration: 400,
          useNativeDriver: true,
        }),
        Animated.spring(formSlideAnim, {
          toValue: 0,
          friction: 8,
          tension: 40,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [hasSelectedType, formFadeAnim, formSlideAnim]);

  // Initialize/reset form based on mode (create vs edit)
  useEffect(() => {
    console.log('[EntryFormScreen] useEffect triggered', {
      isEditing,
      entryId,
      hasExistingEntry: !!existingEntry,
      existingEntryPlace: existingEntry?.place,
    });

    if (isEditing && existingEntry) {
      console.log('[EntryFormScreen] Populating form for editing', {
        title: existingEntry.title,
        entryType: existingEntry.entry_type,
        place: existingEntry.place,
      });

      // Populate form when editing an existing entry
      setTitle(existingEntry.title);
      setEntryType(existingEntry.entry_type as EntryType);
      setHasSelectedType(true);
      setNotes(existingEntry.notes ?? '');
      setLink(existingEntry.link ?? '');
      if (existingEntry.link) {
        fetchOpenGraphTitle(existingEntry.link).then((fetchedTitle) => {
          if (fetchedTitle) setLinkTitle(fetchedTitle);
        });
      }
      if (existingEntry.place) {
        const placeToSet = {
          google_place_id:
            existingEntry.place.google_place_id ?? `existing_${existingEntry.place.id}`,
          name: existingEntry.place.name,
          address: existingEntry.place.address,
          latitude: existingEntry.place.latitude,
          longitude: existingEntry.place.longitude,
          google_photo_url: existingEntry.place.google_photo_url,
          website_url: null,
          country_code: null, // Existing entries don't store country_code
        };
        console.log('[EntryFormScreen] Setting selectedPlace', placeToSet);
        setSelectedPlace(placeToSet);
      } else {
        console.log('[EntryFormScreen] No place data, setting selectedPlace to null');
        setSelectedPlace(null);
      }
      // Set animations to final state for editing
      formFadeAnim.setValue(1);
      formSlideAnim.setValue(0);
    } else if (!isEditing) {
      // Reset form when creating new entry
      setTitle('');
      setLink('');
      setLinkTitle(null);
      setNotes('');
      setPendingMediaIds([]);
      setErrors({});

      // Handle prefill data from photo import
      if (prefillPlace) {
        setEntryType(prefillPlace.category);
        setHasSelectedType(true);
        setSelectedPlace({
          google_place_id: prefillPlace.placeId,
          name: prefillPlace.name,
          address: prefillPlace.address,
          latitude: null,
          longitude: null,
          google_photo_url: null,
          website_url: null,
          country_code: null,
        });
        // Set animations to final state for prefill
        formFadeAnim.setValue(1);
        formSlideAnim.setValue(0);
      } else {
        setEntryType(initialEntryType ?? null);
        setHasSelectedType(!!initialEntryType);
        setSelectedPlace(null);
        // Reset animations
        formFadeAnim.setValue(initialEntryType ? 1 : 0);
        formSlideAnim.setValue(initialEntryType ? 0 : 30);
      }
    }
  }, [
    tripId,
    entryId,
    isEditing,
    existingEntry,
    initialEntryType,
    prefillPlace,
    formFadeAnim,
    formSlideAnim,
  ]);

  // URL validation with length limit
  const MAX_URL_LENGTH = 2048;

  const isValidUrl = useCallback((url: string): boolean => {
    if (!url.trim()) return true; // Empty is valid (optional field)

    if (url.length > MAX_URL_LENGTH) {
      return false;
    }

    try {
      let urlWithProtocol = url;
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        urlWithProtocol = `https://${url}`;
      }

      const parsed = new URL(urlWithProtocol);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, []);

  const handleLinkChange = useCallback(
    (text: string) => {
      setLink(text);
      if (errors.link) setErrors((prev) => ({ ...prev, link: '' }));

      if (linkDebounceRef.current) {
        clearTimeout(linkDebounceRef.current);
      }

      // Don't clear title immediately while typing if we already have one?
      // Actually, if user types, we should probably reset title until we fetch new one
      // or at least when they finish typing.
      // For now, let's keep previous title if it exists until we validate new URL?
      // No, better to reset if they change the URL.
      setLinkTitle(null);

      if (!text.trim()) return;

      linkDebounceRef.current = setTimeout(async () => {
        if (isValidUrl(text)) {
          const fetchedTitle = await fetchOpenGraphTitle(text);
          if (fetchedTitle) setLinkTitle(fetchedTitle);
        }
      }, 1000);
    },
    [errors.link, isValidUrl]
  );

  const validateForm = useCallback((): boolean => {
    const newErrors: Record<string, string> = {};

    if (!entryType) {
      newErrors.type = 'Please select an entry type';
    }

    // Place is required for place, food, and stay types
    const requiresPlace = entryType && ['place', 'food', 'stay'].includes(entryType);
    if (requiresPlace && !selectedPlace) {
      newErrors.place = 'Please select or enter a location';
    }

    // Title is only required when no place is selected (for "experience" type)
    if (!selectedPlace && !title.trim()) {
      newErrors.title = 'Name is required';
    }

    // Validate URL if provided
    if (link.trim() && !isValidUrl(link)) {
      newErrors.link = 'Please enter a valid URL';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [title, entryType, selectedPlace, link, isValidUrl]);

  const handleSubmit = useCallback(async () => {
    if (!validateForm() || !entryType) return;

    setIsSubmitting(true);

    // For new entries, check if user can add more (free tier limit). Premium
    // users are always allowed, so they never pay for the count lookup.
    if (!isEditing) {
      const entryCount = isPremium ? 0 : await getTripEntryCount();
      if (!showPaywallIfNeeded('entries', entryCount)) {
        setIsSubmitting(false);
        return; // Paywall was shown, don't proceed
      }
    }

    try {
      const place: PlaceInput | undefined = selectedPlace
        ? {
            google_place_id: selectedPlace.google_place_id,
            name: selectedPlace.name,
            address: selectedPlace.address,
            latitude: selectedPlace.latitude,
            longitude: selectedPlace.longitude,
            google_photo_url: selectedPlace.google_photo_url,
          }
        : undefined;

      // Use place name as title when a place is selected, otherwise use the title field
      const entryTitle = selectedPlace ? selectedPlace.name : title.trim();

      if (isEditing && entryId) {
        await updateEntry.mutateAsync({
          entryId,
          data: {
            title: entryTitle,
            entry_type: entryType,
            notes: notes.trim() || undefined,
            link: link.trim() || undefined,
            place,
          },
        });
      } else {
        const entryData: CreateEntryInput = {
          trip_id: tripId,
          title: entryTitle,
          entry_type: entryType,
          notes: notes.trim() || undefined,
          link: link.trim() || undefined,
          place,
          pending_media_ids: pendingMediaIds.length > 0 ? pendingMediaIds : undefined,
        };

        await createEntry.mutateAsync(entryData);
      }

      navigation.goBack();
    } catch {
      Alert.alert(
        'Error',
        isEditing
          ? 'Failed to update entry. Please try again.'
          : 'Failed to create entry. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [
    validateForm,
    isEditing,
    entryId,
    tripId,
    title,
    entryType,
    link,
    notes,
    selectedPlace,
    pendingMediaIds,
    createEntry,
    updateEntry,
    navigation,
    isPremium,
    getTripEntryCount,
    showPaywallIfNeeded,
  ]);

  // Handle type selection with animation
  const handleTypeSelect = (type: EntryType) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setEntryType(type);
    if (!hasSelectedType) {
      setHasSelectedType(true);
    }
  };

  // Handle changing the selected type
  const handleChangeType = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setHasSelectedType(false);
    // Reset animations for when they come back
    formFadeAnim.setValue(0);
    formSlideAnim.setValue(30);
  };

  // Scroll to notes field when focused
  const handleNotesFocus = useCallback(() => {
    // Small delay to allow keyboard to appear, then scroll to end
    // since notes and save button are at the bottom of the form
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 150);
  }, []);

  // Handle delete entry
  const handleDelete = useCallback(() => {
    if (!entryId) return;

    Alert.alert('Delete Entry', 'Are you sure you want to delete this entry?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteEntry.mutateAsync({ entryId, tripId });
            navigation.goBack();
          } catch {
            Alert.alert('Error', 'Failed to delete entry. Please try again.');
          }
        },
      },
    ]);
  }, [entryId, tripId, deleteEntry, navigation]);

  if (isEditing && isLoadingEntry) {
    return (
      <View style={[styles.centered, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={colors.sunsetGold} />
      </View>
    );
  }

  const showPlaceInput = entryType && ['place', 'food', 'stay'].includes(entryType);

  return (
    <View style={styles.container}>
      {/* Custom Header - owns the top inset so its opaque background covers the status-bar band */}
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerRow}>
          <GlassBackButton onPress={() => navigation.goBack()} />
          <Text style={styles.headerTitle}>{isEditing ? 'Edit Entry' : 'Add Entry'}</Text>
          <View style={styles.headerSpacer} />
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.keyboardAvoid}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + 44 : 0}
      >
        <ScrollView
          ref={scrollViewRef}
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          scrollEnabled={scrollEnabled}
        >
          {/* Subtitle with trip context */}
          <Text style={styles.headerSubtitle}>
            {isEditing
              ? 'Update your memory'
              : trip?.name
                ? `Adding to ${trip.name}`
                : 'What would you like to remember?'}
          </Text>

          {/* Category Selection */}
          <CategorySelector
            entryType={entryType}
            hasSelectedType={hasSelectedType}
            onTypeSelect={handleTypeSelect}
            onChangeType={handleChangeType}
          />

          {/* Animated form fields */}
          {hasSelectedType && (
            <Animated.View
              style={{
                opacity: isEditing ? 1 : formFadeAnim,
                transform: [{ translateY: isEditing ? 0 : formSlideAnim }],
                zIndex: 10, // Ensure content layering works
              }}
            >
              {/* Location (conditional - for place, food, stay) */}
              {showPlaceInput && (
                <View
                  style={[
                    styles.section,
                    { zIndex: 2000 },
                    Platform.OS === 'ios' ? { zIndex: 2000 } : { elevation: 2000 },
                  ]}
                >
                  <Text style={styles.sectionLabel}>LOCATION</Text>
                  <PlacesAutocomplete
                    value={selectedPlace}
                    onSelect={(place) => {
                      setSelectedPlace(place);
                      if (errors.place) setErrors((prev) => ({ ...prev, place: '' }));
                      // Auto-fill the link field with the place's website URL if available
                      if (place?.website_url && !link.trim()) {
                        setLink(place.website_url);
                      }
                    }}
                    placeholder="Search for a place..."
                    countryCode={trip?.country_code}
                    onDropdownOpen={(isOpen) => {
                      setScrollEnabled(!isOpen);
                      setIsDropdownOpen(isOpen);
                    }}
                    onFocus={() => setIsDropdownOpen(true)}
                    onBlur={() => setIsDropdownOpen(false)}
                  />
                  {errors.place && (
                    <Text style={styles.errorText} testID="error-location-required">
                      {errors.place}
                    </Text>
                  )}
                </View>
              )}

              {/* Name - only shown when no place is selected */}
              {!selectedPlace && (
                <View style={styles.section}>
                  <GlassInput
                    label="NAME"
                    placeholder="Give this entry a name"
                    value={title}
                    onChangeText={(text) => {
                      setTitle(text);
                      if (errors.title) setErrors((prev) => ({ ...prev, title: '' }));
                    }}
                    error={errors.title}
                    returnKeyType="next"
                    testID="entry-title-input"
                  />
                </View>
              )}

              {/* Link (optional) */}
              <View style={styles.section}>
                {linkTitle ? (
                  <>
                    <Text style={styles.sectionLabel}>LINK</Text>
                    <SmartLinkDisplay
                      url={link}
                      title={linkTitle}
                      onChange={() => setLinkTitle(null)}
                    />
                  </>
                ) : (
                  <GlassInput
                    label="LINK (OPTIONAL)"
                    placeholder="Add website URL"
                    value={link}
                    onChangeText={handleLinkChange}
                    error={errors.link}
                    keyboardType="url"
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="next"
                    testID="entry-link-input"
                  />
                )}
              </View>

              {/* Nearby Photo Suggestions */}
              {showPlaceInput && selectedPlace?.latitude != null && (
                <NearbyPhotoSuggestions
                  photos={nearbyPhotos}
                  isLoading={nearbyPhotosLoading}
                  cacheExists={cacheExists}
                  onPhotoSelect={handleAddNearbyPhoto}
                  remainingSlots={MAX_PHOTOS_PER_ENTRY - photoCount}
                  addedPhotoIds={addedNearbyPhotoIds}
                />
              )}

              {/* Photos Section */}
              <View style={styles.section}>
                <View style={styles.photosLabelRow}>
                  <Text style={[styles.sectionLabel, styles.photosLabel]}>PHOTOS</Text>
                  <Text style={styles.photoCountLabel}>
                    {photoCount}/{MAX_PHOTOS_PER_ENTRY}
                  </Text>
                </View>
                <View style={styles.photoGalleryContainer}>
                  <EntryMediaGallery
                    ref={mediaGalleryRef}
                    entryId={isEditing ? entryId : undefined}
                    tripId={!isEditing ? tripId : undefined}
                    editable={true}
                    onPendingMediaChange={!isEditing ? setPendingMediaIds : undefined}
                    onMediaCountChange={setPhotoCount}
                    initialPhotoUris={!isEditing ? prefillPhotos : undefined}
                  />
                </View>
              </View>

              {/* Notes */}
              <View style={styles.section}>
                <GlassInput
                  label="NOTES"
                  placeholder="What made this memorable?"
                  value={notes}
                  onChangeText={setNotes}
                  onFocus={handleNotesFocus}
                  multiline
                  testID="entry-notes-input"
                />
              </View>
            </Animated.View>
          )}
        </ScrollView>

        {/* Sticky footer - always visible at bottom */}
        {hasSelectedType && !isDropdownOpen && (
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <Button
              title={isEditing ? 'Save Changes' : 'Save Entry'}
              onPress={handleSubmit}
              loading={isSubmitting}
              disabled={isSubmitting}
              testID="entry-save-button"
            />
            {isEditing && (
              <Button
                title="Delete Entry"
                onPress={handleDelete}
                variant="destructive"
                style={styles.deleteButton}
                testID="entry-delete-button"
              />
            )}
          </View>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.warmCream,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.warmCream,
  },
  header: {
    backgroundColor: colors.warmCream,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
    zIndex: 3000, // Always on top
    elevation: 20, // For Android
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTitle: {
    flex: 1,
    fontFamily: fonts.playfair.bold,
    fontSize: 24,
    color: colors.midnightNavy,
    textAlign: 'center',
    lineHeight: 44,
  },
  headerSpacer: {
    width: 44,
  },
  keyboardAvoid: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  headerSubtitle: {
    fontFamily: fonts.openSans.regular,
    fontSize: 16,
    color: colors.textSecondary,
    marginBottom: 24,
    lineHeight: 24,
  },
  section: {
    marginBottom: 24,
  },
  sectionLabel: {
    fontFamily: fonts.oswald.medium,
    fontSize: 12,
    color: colors.midnightNavy,
    marginBottom: 12,
    letterSpacing: 1.5,
    opacity: 0.7,
    textTransform: 'uppercase',
  },
  // Photo gallery
  photosLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  photosLabel: {
    marginBottom: 0, // Override when inside row
  },
  photoCountLabel: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 12,
    color: colors.textSecondary,
    letterSpacing: 0.5,
  },
  photoGalleryContainer: {
    backgroundColor: 'rgba(255, 255, 255, 0.5)',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.6)',
    overflow: 'hidden',
  },

  // Error text
  errorText: {
    fontSize: 13,
    color: colors.adobeBrick,
    marginTop: 8,
    marginLeft: 4,
    fontFamily: fonts.openSans.regular,
  },

  // Footer - sticky at bottom
  footer: {
    paddingTop: 16,
    paddingHorizontal: 20,
    backgroundColor: colors.warmCream,
  },
  deleteButton: {
    marginTop: 12,
  },
});
