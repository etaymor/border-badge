import { memo, useCallback, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors } from '@constants/colors';
import { fonts } from '@constants/typography';
import type { EntryWithPlace } from '@hooks/useEntries';

// Entry type display configuration - Icon-only tinted pills
const ENTRY_TYPE_CONFIG: Record<
  string,
  { icon: keyof typeof Ionicons.glyphMap; color: string; bgTint: string }
> = {
  place: {
    icon: 'location-outline',
    color: colors.midnightNavy,
    bgTint: 'rgba(23, 42, 58, 0.08)',
  },
  food: {
    icon: 'restaurant-outline',
    color: '#D4A373', // Latte gold
    bgTint: 'rgba(212, 163, 115, 0.15)',
  },
  stay: {
    icon: 'bed-outline',
    color: '#8D99AE', // Slate blue
    bgTint: 'rgba(141, 153, 174, 0.15)',
  },
  experience: {
    icon: 'sparkles-outline',
    color: '#6B705C', // Olive
    bgTint: 'rgba(107, 112, 92, 0.15)',
  },
};

interface ListCreateEntryItemProps {
  entry: EntryWithPlace;
  selected: boolean;
  /** Stable callback taking the entry id, so toggling one row leaves the others memoized. */
  onToggle: (entryId: string) => void;
  isLast: boolean;
}

function ListCreateEntryItemComponent({
  entry,
  selected,
  onToggle,
  isLast,
}: ListCreateEntryItemProps) {
  const checkboxScale = useRef(new Animated.Value(1)).current;
  const typeConfig = ENTRY_TYPE_CONFIG[entry.entry_type] || ENTRY_TYPE_CONFIG.place;
  const entryId = entry.id;

  const handleToggle = useCallback(() => {
    // Bounce animation
    Animated.sequence([
      Animated.spring(checkboxScale, {
        toValue: 1.15,
        friction: 3,
        tension: 200,
        useNativeDriver: true,
      }),
      Animated.spring(checkboxScale, {
        toValue: 1,
        friction: 5,
        tension: 100,
        useNativeDriver: true,
      }),
    ]).start();
    onToggle(entryId);
  }, [checkboxScale, onToggle, entryId]);

  return (
    <View>
      <Pressable
        style={[styles.entryItem, selected && styles.entryItemSelected]}
        onPress={handleToggle}
      >
        {/* Checkbox with scale animation */}
        <Animated.View
          style={[styles.checkboxContainer, { transform: [{ scale: checkboxScale }] }]}
        >
          <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
            {selected && <Ionicons name="checkmark" size={14} color={colors.white} />}
          </View>
        </Animated.View>

        {/* Entry Info */}
        <View style={styles.entryContent}>
          <Text style={styles.entryTitle} numberOfLines={2}>
            {entry.title}
          </Text>
        </View>

        {/* Entry Type Icon Pill */}
        <View style={[styles.typeChip, { backgroundColor: typeConfig.bgTint }]}>
          <Ionicons name={typeConfig.icon} size={16} color={typeConfig.color} />
        </View>
      </Pressable>
      {!isLast && <View style={styles.separator} />}
    </View>
  );
}

export const ListCreateEntryItem = memo(ListCreateEntryItemComponent);

const styles = StyleSheet.create({
  separator: {
    height: 1,
    backgroundColor: 'rgba(23, 42, 58, 0.06)',
    marginHorizontal: 16,
  },
  entryItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: 'transparent',
  },
  entryItemSelected: {
    backgroundColor: 'rgba(255, 198, 54, 0.06)', // Subtle gold tint
  },
  checkboxContainer: {
    padding: 4,
    marginRight: 14,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 11, // Circle
    borderWidth: 2,
    borderColor: 'rgba(23, 42, 58, 0.25)',
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxSelected: {
    backgroundColor: colors.sunsetGold,
    borderColor: colors.sunsetGold,
  },
  entryContent: {
    flex: 1,
    marginRight: 12,
  },
  entryTitle: {
    fontFamily: fonts.playfair.bold,
    fontSize: 16,
    color: colors.textPrimary,
    lineHeight: 22,
  },
  typeChip: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
