import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, GlassBackButton, GlassInput } from '@components/ui';
import { ListSuccessView } from '@components/lists';
import { ListCreateEntryItem } from '@components/lists/ListCreateEntryItem';
import { colors } from '@constants/colors';
import { fonts } from '@constants/typography';
import type { TripsStackScreenProps } from '@navigation/types';
import { useEntries } from '@hooks/useEntries';
import { useCreateList, ListDetail } from '@hooks/useLists';

type Props = TripsStackScreenProps<'ListCreate'>;

export function ListCreateScreen({ route, navigation }: Props) {
  const { tripId } = route.params;
  const insets = useSafeAreaInsets();

  const { data: entries, isLoading: entriesLoading } = useEntries(tripId);
  const createList = useCreateList();

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string> | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Initialize selected entries to all entries when loaded
  const effectiveSelectedIds = useMemo(
    () => selectedEntryIds ?? (entries ? new Set(entries.map((e) => e.id)) : new Set<string>()),
    [selectedEntryIds, entries]
  );
  const [createdList, setCreatedList] = useState<ListDetail | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Toggle entry selection
  const toggleEntry = useCallback(
    (entryId: string) => {
      setSelectedEntryIds((prev) => {
        // Initialize from entries if null
        const current = prev ?? (entries ? new Set(entries.map((e) => e.id)) : new Set<string>());
        const next = new Set(current);
        if (next.has(entryId)) {
          next.delete(entryId);
        } else {
          next.add(entryId);
        }
        return next;
      });
    },
    [entries]
  );

  // Select all
  const handleSelectAll = useCallback(() => {
    if (!entries) return;
    setSelectedEntryIds(new Set(entries.map((e) => e.id)));
  }, [entries]);

  // Clear all
  const handleClearAll = useCallback(() => {
    setSelectedEntryIds(new Set());
  }, []);

  // Validate form
  const validateForm = useCallback((): boolean => {
    const newErrors: Record<string, string> = {};

    if (!name.trim()) {
      newErrors.name = 'List name is required';
    }

    if (effectiveSelectedIds.size === 0) {
      newErrors.entries = 'Select at least one entry';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [name, effectiveSelectedIds]);

  // Submit
  const handleSubmit = useCallback(async () => {
    if (!validateForm()) return;

    setIsSubmitting(true);
    try {
      const list = await createList.mutateAsync({
        tripId,
        data: {
          name: name.trim(),
          description: description.trim() || undefined,
          entry_ids: Array.from(effectiveSelectedIds),
        },
      });

      setCreatedList(list);
    } catch {
      Alert.alert('Error', 'Failed to create list. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }, [validateForm, tripId, name, description, effectiveSelectedIds, createList]);

  // Handle done
  const handleDone = useCallback(() => {
    navigation.goBack();
  }, [navigation]);

  // Check if all entries are selected
  const allSelected = entries ? effectiveSelectedIds.size === entries.length : false;

  // Show success view after creation
  if (createdList) {
    return <ListSuccessView list={createdList} onDone={handleDone} />;
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Custom Header */}
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <GlassBackButton onPress={() => navigation.goBack()} />
          <Text style={styles.headerTitle}>New List</Text>
          <View style={styles.headerSpacer} />
        </View>
      </View>

      {/* Main Content */}
      {entriesLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={colors.midnightNavy} />
          <Text style={styles.loadingText}>Loading entries...</Text>
        </View>
      ) : entries && entries.length > 0 ? (
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Form Section */}
          <View style={styles.formSection}>
            {/* List Name */}
            <GlassInput
              label="LIST NAME"
              placeholder="e.g., Best Restaurants in Paris"
              value={name}
              onChangeText={(text) => {
                setName(text);
                if (errors.name) setErrors((prev) => ({ ...prev, name: '' }));
              }}
              error={errors.name}
              returnKeyType="next"
            />

            {/* Description */}
            <GlassInput
              label="DESCRIPTION (OPTIONAL)"
              placeholder="Tell people what this list is about..."
              value={description}
              onChangeText={setDescription}
              multiline
            />

            {/* Entries Header */}
            <View style={styles.entriesHeader}>
              <Text style={styles.label}>SELECT ENTRIES</Text>
              <Pressable
                onPress={allSelected ? handleClearAll : handleSelectAll}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.actionText}>{allSelected ? 'Clear all' : 'Select all'}</Text>
              </Pressable>
            </View>
            {errors.entries && <Text style={styles.errorText}>{errors.entries}</Text>}
          </View>

          {/* Entry Selection List */}
          <View style={styles.glassWrapper}>
            <View style={styles.glassContainer}>
              <View style={styles.glassInner}>
                {entries.map((entry, index) => (
                  <ListCreateEntryItem
                    key={entry.id}
                    entry={entry}
                    selected={effectiveSelectedIds.has(entry.id)}
                    onToggle={toggleEntry}
                    isLast={index === entries.length - 1}
                  />
                ))}
              </View>
            </View>
          </View>

          {/* Footer */}
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) + 16 }]}>
            <Button
              title="Create List"
              onPress={handleSubmit}
              loading={isSubmitting}
              disabled={isSubmitting || effectiveSelectedIds.size === 0}
            />
          </View>
        </ScrollView>
      ) : (
        <View style={styles.emptyContainer}>
          <Ionicons name="bookmark-outline" size={48} color={colors.textTertiary} />
          <Text style={styles.emptyText}>No entries in this trip yet</Text>
          <Text style={styles.emptySubtext}>
            Add some entries to your trip first, then create a shareable list
          </Text>
          <View style={styles.backButtonContainer}>
            <Button title="Go Back" onPress={() => navigation.goBack()} variant="outline" />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.warmCream,
  },
  header: {
    backgroundColor: colors.warmCream,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
    zIndex: 10,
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
  scrollView: {
    flex: 1,
  },
  listContent: {
    flexGrow: 1,
  },
  formSection: {
    padding: 24,
    paddingTop: 8,
    paddingBottom: 0,
  },
  label: {
    fontFamily: fonts.oswald.medium,
    fontSize: 12,
    color: colors.midnightNavy,
    textTransform: 'uppercase',
    letterSpacing: 1.5,
    opacity: 0.7,
  },
  errorText: {
    fontFamily: fonts.openSans.regular,
    fontSize: 13,
    color: colors.adobeBrick,
    marginTop: 6,
    marginLeft: 4,
  },
  // Public Status Card
  publicStatusCard: {
    flexDirection: 'row',
    backgroundColor: colors.white, // Pop against cream background
    borderRadius: 20, // Standardized 20px
    padding: 16,
    marginBottom: 32,
    alignItems: 'center',
    ...Platform.select({
      ios: {
        shadowColor: colors.shadow,
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.08,
        shadowRadius: 12,
      },
      android: {
        elevation: 3,
      },
    }),
  },
  publicStatusIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(255, 198, 54, 0.15)', // Light Gold
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  publicStatusContent: {
    flex: 1,
  },
  publicStatusTitle: {
    fontFamily: fonts.playfair.bold,
    fontSize: 18,
    color: colors.midnightNavy,
    marginBottom: 4,
  },
  publicStatusDescription: {
    fontFamily: fonts.openSans.regular,
    fontSize: 14,
    color: colors.textSecondary,
    lineHeight: 20,
  },
  // Entries Header
  entriesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  actionText: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 13,
    color: colors.sunsetGold,
  },
  // Glass Container for entries
  glassWrapper: {
    paddingHorizontal: 24,
    marginBottom: 8,
  },
  glassContainer: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.6)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.8)',
    ...Platform.select({
      ios: {
        shadowColor: colors.midnightNavy,
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.08,
        shadowRadius: 12,
      },
      android: {
        elevation: 4,
      },
    }),
  },
  glassInner: {
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  loadingContainer: {
    padding: 40,
    alignItems: 'center',
  },
  loadingText: {
    fontFamily: fonts.openSans.regular,
    fontSize: 14,
    color: colors.textSecondary,
    marginTop: 8,
  },
  emptyContainer: {
    flex: 1,
    padding: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 18,
    color: colors.midnightNavy,
    marginTop: 16,
  },
  emptySubtext: {
    fontFamily: fonts.openSans.regular,
    fontSize: 15,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 24,
  },
  backButtonContainer: {
    minWidth: 120,
  },
  footer: {
    padding: 24,
    paddingTop: 16,
  },
});
