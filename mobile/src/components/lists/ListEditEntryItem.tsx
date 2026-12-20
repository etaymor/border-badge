import { memo, useCallback } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors } from '@constants/colors';
import { fonts } from '@constants/typography';
import type { EntryWithPlace } from '@hooks/useEntries';

interface ListEditEntryItemProps {
  entry: EntryWithPlace;
  selected: boolean;
  /** Stable callback taking the entry id, so toggling one row leaves the others memoized. */
  onToggle: (entryId: string) => void;
}

function ListEditEntryItemComponent({ entry, selected, onToggle }: ListEditEntryItemProps) {
  const entryId = entry.id;
  const handlePress = useCallback(() => onToggle(entryId), [onToggle, entryId]);

  return (
    <TouchableOpacity
      style={[styles.entryItem, selected && styles.entryItemSelected]}
      onPress={handlePress}
      activeOpacity={0.7}
    >
      <View style={styles.entryContent}>
        <Text style={[styles.entryTitle, selected && styles.entryTitleSelected]} numberOfLines={2}>
          {entry.title}
        </Text>
      </View>

      <View style={styles.entryRightSide}>
        <View style={[styles.entryTypeBadge, selected && styles.entryTypeBadgeSelected]}>
          <Text style={[styles.entryTypeText, selected && styles.entryTypeTextSelected]}>
            {entry.entry_type}
          </Text>
        </View>

        {selected ? (
          <Ionicons name="checkmark-circle" size={24} color={colors.midnightNavy} />
        ) : (
          <View style={styles.uncheckedCircle} />
        )}
      </View>
    </TouchableOpacity>
  );
}

export const ListEditEntryItem = memo(ListEditEntryItemComponent);

const styles = StyleSheet.create({
  entryItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    backgroundColor: colors.white,
    borderRadius: 20,
    marginHorizontal: 16,
    marginBottom: 12,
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
  entryItemSelected: {
    backgroundColor: colors.sunsetGold,
    ...Platform.select({
      ios: {
        shadowColor: colors.sunsetGold,
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.25,
        shadowRadius: 16,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  entryContent: {
    flex: 1,
    marginRight: 16,
  },
  entryTitle: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 16,
    color: colors.midnightNavy,
    lineHeight: 22,
  },
  entryTitleSelected: {
    color: colors.midnightNavy,
  },
  entryRightSide: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  entryTypeBadge: {
    backgroundColor: 'rgba(23, 42, 58, 0.05)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  entryTypeBadgeSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
  entryTypeText: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 11,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  entryTypeTextSelected: {
    color: colors.midnightNavy,
  },
  uncheckedCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'rgba(23, 42, 58, 0.1)',
    backgroundColor: 'transparent',
  },
});
