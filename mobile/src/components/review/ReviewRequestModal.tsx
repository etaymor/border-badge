/**
 * ReviewRequestModal - Personal note from the founder asking for a store rating
 *
 * "Rate Atlasi" sends the user to the store's review page; "Maybe Later" (or
 * tapping outside the card) dismisses the note and starts the cooldown.
 */
import React from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ImageSourcePropType,
} from 'react-native';
import * as Haptics from 'expo-haptics';

import { Text } from '@components/ui';
import { colors, withAlpha } from '@constants/colors';
import { fonts } from '@constants/typography';

const FOUNDER_NAME = 'Emerson';

// Set to require('../../../assets/<file>') once there is a headshot. Until then
// the avatar shows the founder's initial.
const FOUNDER_PHOTO: ImageSourcePropType | null = null;

const STORE_NAME = Platform.OS === 'android' ? 'Google Play' : 'the App Store';

interface ReviewRequestModalProps {
  visible: boolean;
  onRate: () => void;
  onDismiss: () => void;
}

export function ReviewRequestModal({ visible, onRate, onDismiss }: ReviewRequestModalProps) {
  const handleRate = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {
      // Haptics not available - continue silently
    });
    onRate();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
      accessibilityViewIsModal
    >
      <Pressable style={styles.overlay} onPress={onDismiss} accessible={false}>
        <Pressable
          style={styles.dialog}
          onPress={(e) => e.stopPropagation()}
          // Keep the card's own children individually reachable by VoiceOver
          accessible={false}
        >
          <View style={styles.header}>
            <View style={styles.avatar}>
              {FOUNDER_PHOTO ? (
                <Image
                  source={FOUNDER_PHOTO}
                  style={styles.avatarImage}
                  accessibilityLabel={FOUNDER_NAME}
                />
              ) : (
                <Text style={styles.avatarInitial} responsive={false} accessible={false}>
                  {FOUNDER_NAME.charAt(0)}
                </Text>
              )}
            </View>
            <Text style={styles.title} accessibilityRole="header">
              A quick favor?
            </Text>
          </View>

          <Text style={styles.message}>
            I built Atlasi because I love to travel, and no other app kept track of where I’d been
            and where I wanted to go next.
          </Text>
          <Text style={styles.message}>
            If it’s helping you, a quick rating on {STORE_NAME} helps other travelers find it.
          </Text>

          <Text style={styles.signature}>{FOUNDER_NAME}</Text>

          <View style={styles.buttonRow}>
            <Pressable
              style={[styles.button, styles.laterButton]}
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel="Maybe Later"
            >
              <Text style={styles.buttonText}>Maybe Later</Text>
            </Pressable>
            <Pressable
              style={[styles.button, styles.rateButton]}
              onPress={handleRate}
              accessibilityRole="button"
              accessibilityLabel="Rate Atlasi"
              accessibilityHint={`Opens ${STORE_NAME}`}
            >
              <Text style={styles.buttonText}>Rate Atlasi</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const AVATAR_SIZE = 64;

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  dialog: {
    backgroundColor: colors.warmCream,
    borderRadius: 24,
    padding: 24,
    width: '100%',
    maxWidth: 380,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 16,
  },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    overflow: 'hidden',
    backgroundColor: colors.midnightNavy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
  },
  avatarInitial: {
    fontFamily: fonts.playfair.bold,
    fontSize: 28,
    lineHeight: 36,
    color: colors.warmCream,
  },
  title: {
    flex: 1,
    fontFamily: fonts.playfair.bold,
    fontSize: 24,
    lineHeight: 30,
    color: colors.midnightNavy,
  },
  message: {
    fontFamily: fonts.openSans.regular,
    fontSize: 16,
    lineHeight: 24,
    color: colors.stormGray,
    marginBottom: 16,
  },
  signature: {
    fontFamily: fonts.dawning.regular,
    fontSize: 36,
    lineHeight: 48,
    color: colors.adobeBrick,
    marginBottom: 20,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 12,
  },
  button: {
    flex: 1,
    paddingVertical: 14,
    paddingHorizontal: 8,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laterButton: {
    backgroundColor: withAlpha(colors.midnightNavy, 0.08),
  },
  rateButton: {
    backgroundColor: colors.sunsetGold,
  },
  buttonText: {
    fontFamily: fonts.openSans.semiBold,
    fontSize: 15,
    color: colors.midnightNavy,
    textAlign: 'center',
  },
});
