/**
 * useReviewRequest - Hook for managing app review request flow
 *
 * Provides eligibility checks and handlers for the founder's-note review prompt.
 * Rating opens the store's review page, with the native in-app prompt as a fallback.
 */
import { useCallback, useRef } from 'react';
import { Linking, Platform } from 'react-native';
import * as StoreReview from 'expo-store-review';

import {
  useReviewStore,
  selectCanShowPrompt,
  selectHasTriggeredPostOnboarding,
  selectHasTriggeredFirstSocialSave,
  selectHasTriggeredFirstPhotoImport,
} from '@stores/reviewStore';
import { Analytics } from '@services/analytics';

// The rate button deep-links to the store rather than calling requestReview():
// the OS rate-limits that prompt and may silently show nothing, which would make
// an explicit "Rate Atlasi" tap look broken.
const STORE_REVIEW_URL =
  Platform.OS === 'android'
    ? 'market://details?id=com.atlasi.app&showAllReviews=true'
    : 'itms-apps://itunes.apple.com/app/viewContentsUserReviews/id6757568311?action=write-review';

export type ReviewTrigger =
  | 'post_onboarding'
  | 'country_visited'
  | 'first_social_save'
  | 'first_photo_import';

interface UseReviewRequestReturn {
  /**
   * Check if review prompt should be shown for this trigger.
   * This is a PURE CHECK - no side effects.
   */
  checkEligibility: (trigger: ReviewTrigger) => boolean;

  /**
   * Mark the trigger as used and start the review flow.
   * Call this AFTER checkEligibility returns true.
   * Returns true if the flow should proceed.
   */
  startReviewFlow: (trigger: ReviewTrigger) => boolean;

  /**
   * User tapped the rate button.
   * This marks review as "completed" and opens the store's review page.
   */
  handleRate: (trigger: ReviewTrigger) => Promise<void>;

  /**
   * Record that user dismissed without responding.
   * This starts the 7-day cooldown but does NOT mark as completed.
   */
  handleDismiss: (trigger: ReviewTrigger) => void;
}

export function useReviewRequest(): UseReviewRequestReturn {
  // Get actions directly from store (stable references)
  const {
    markReviewCompleted,
    recordPromptShown,
    markPostOnboardingTriggered,
    markFirstSocialSaveTriggered,
    markFirstPhotoImportTriggered,
  } = useReviewStore.getState();

  // Prevent multiple triggers in same render cycle
  // NOTE: This lock is per-trigger type, not global. Multiple different triggers
  // can fire in sequence (e.g., post_onboarding followed by first_social_save).
  // The lock only prevents the SAME trigger from firing twice, which is appropriate
  // since each trigger is designed to fire only once per lifecycle (except country_visited).
  const triggerLockRef = useRef<string | null>(null);

  // Pure eligibility check - NO SIDE EFFECTS
  // Uses getState() to always read fresh state at call time, avoiding stale closures
  const checkEligibility = useCallback((trigger: ReviewTrigger): boolean => {
    const state = useReviewStore.getState();

    // Check global eligibility first
    if (!selectCanShowPrompt(state)) {
      return false;
    }

    // Check trigger-specific eligibility
    switch (trigger) {
      case 'post_onboarding':
        return !selectHasTriggeredPostOnboarding(state);

      case 'first_social_save':
        return !selectHasTriggeredFirstSocialSave(state);

      case 'first_photo_import':
        return !selectHasTriggeredFirstPhotoImport(state);

      case 'country_visited':
        // No first-time restriction for country visits
        return true;

      default:
        return false;
    }
  }, []); // No dependencies needed - reads fresh state each call

  // Mark trigger as used - call AFTER checkEligibility returns true
  const startReviewFlow = useCallback(
    (trigger: ReviewTrigger): boolean => {
      // Prevent double-triggering
      if (triggerLockRef.current === trigger) {
        return false;
      }
      triggerLockRef.current = trigger;

      // Mark the trigger as used
      switch (trigger) {
        case 'post_onboarding':
          markPostOnboardingTriggered();
          break;
        case 'first_social_save':
          markFirstSocialSaveTriggered();
          break;
        case 'first_photo_import':
          markFirstPhotoImportTriggered();
          break;
        case 'country_visited':
          // No marking needed - can trigger multiple times
          break;
      }

      Analytics.reviewSatisfactionShown(trigger);
      return true;
    },
    [markPostOnboardingTriggered, markFirstSocialSaveTriggered, markFirstPhotoImportTriggered]
  );

  const requestNativeReview = useCallback(async (): Promise<void> => {
    try {
      const hasAction = await StoreReview.hasAction();
      if (!hasAction) {
        Analytics.reviewNativeUnavailable();
        return;
      }

      Analytics.reviewNativeRequested();
      await StoreReview.requestReview();
    } catch (error) {
      console.warn('Failed to request native review:', error);
      Analytics.reviewNativeError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const openStoreReview = useCallback(async (): Promise<void> => {
    try {
      await Linking.openURL(STORE_REVIEW_URL);
      Analytics.reviewStoreOpened();
    } catch (error) {
      console.warn('Failed to open store review page:', error);
      await requestNativeReview();
    }
  }, [requestNativeReview]);

  const handleRate = useCallback(
    async (trigger: ReviewTrigger) => {
      Analytics.reviewSatisfactionPositive(trigger);
      markReviewCompleted();

      await openStoreReview();

      // Reset lock so the same trigger can fire again in future sessions
      triggerLockRef.current = null;
    },
    [markReviewCompleted, openStoreReview]
  );

  const handleDismiss = useCallback(
    (trigger: ReviewTrigger) => {
      Analytics.reviewSatisfactionDismissed(trigger);
      recordPromptShown(); // Start cooldown

      // Reset lock so the same trigger can fire again in future sessions
      triggerLockRef.current = null;
    },
    [recordPromptShown]
  );

  return {
    checkEligibility,
    startReviewFlow,
    handleRate,
    handleDismiss,
  };
}
