import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { NavigationState } from '@react-navigation/native';
import type { Session } from '@supabase/supabase-js';

import {
  NAVIGATION_STATE_VERSION,
  sanitizeNavigationState,
  validatePersistedState,
  type PersistedNavigationState,
} from '@utils/navigationPersistence';

const NAVIGATION_STATE_KEY = 'navigation-state';

// Trailing debounce window for navigation-state writes. Rapid navigation
// (e.g. tab switches, quick push/pop) previously wrote to AsyncStorage on every
// single state change; we coalesce those into one write ~1s after the last
// change. The read/restore path stays immediate.
const NAVIGATION_STATE_WRITE_DEBOUNCE_MS = 1000;

/**
 * Manages navigation state persistence (save/restore/clear).
 * Only restores state for authenticated users to prevent navigating to
 * auth-required screens before auth is ready.
 */
export function useNavigationPersistence(session: Session | null) {
  const [isNavigationReady, setIsNavigationReady] = useState(false);
  const [initialNavigationState, setInitialNavigationState] = useState<
    NavigationState | undefined
  >();

  const isAuthenticated = !!session;
  // Depend on the user, not the Session object: TOKEN_REFRESHED swaps in a new
  // Session hourly, which would otherwise hand NavigationContainer a new
  // onStateChange prop for no reason.
  const userId = session?.user?.id ?? null;

  // Debounced write bookkeeping: a pending timer plus the latest navigation
  // state. Sanitizing + serializing the whole tree is deferred to the trailing
  // write, so a navigation change costs only a ref store and a timer reset.
  const writeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingStateRef = useRef<NavigationState | null>(null);

  const flushNavigationWrite = useCallback(() => {
    if (writeTimerRef.current) {
      clearTimeout(writeTimerRef.current);
      writeTimerRef.current = null;
    }
    const state = pendingStateRef.current;
    if (state == null) return;
    pendingStateRef.current = null;
    let payload: string;
    try {
      // Sanitize state to remove sensitive params before persisting.
      const persistedState: PersistedNavigationState = {
        state: sanitizeNavigationState(state),
        timestamp: Date.now(),
        version: NAVIGATION_STATE_VERSION,
      };
      payload = JSON.stringify(persistedState);
    } catch (error) {
      console.warn('Failed to serialize navigation state:', error);
      return;
    }
    AsyncStorage.setItem(NAVIGATION_STATE_KEY, payload).catch((error) => {
      console.warn('Failed to save navigation state:', error);
    });
  }, []);

  // Flush any pending write on unmount so the final state is not lost.
  useEffect(() => {
    return () => {
      flushNavigationWrite();
    };
  }, [flushNavigationWrite]);

  // Restore navigation state on app launch (only for authenticated users)
  useEffect(() => {
    let cancelled = false;

    const restoreNavigationState = async () => {
      try {
        if (!isAuthenticated) {
          setIsNavigationReady(true);
          return;
        }

        const savedData = await AsyncStorage.getItem(NAVIGATION_STATE_KEY);
        if (cancelled) return;

        if (savedData) {
          const persisted = JSON.parse(savedData) as PersistedNavigationState;
          const validState = validatePersistedState(persisted);

          if (validState) {
            setInitialNavigationState(validState);
          } else {
            await AsyncStorage.removeItem(NAVIGATION_STATE_KEY);
          }
        }
      } catch (error) {
        console.warn('Failed to restore navigation state:', error);
        // Clean up corrupted state before marking ready
        try {
          await AsyncStorage.removeItem(NAVIGATION_STATE_KEY);
        } catch {
          // Ignore cleanup errors
        }
      } finally {
        if (!cancelled) {
          setIsNavigationReady(true);
        }
      }
    };

    restoreNavigationState();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  // Clear navigation state when user signs out
  useEffect(() => {
    if (!isAuthenticated) {
      // Drop any pending debounced write so we don't resurrect stale state.
      if (writeTimerRef.current) {
        clearTimeout(writeTimerRef.current);
        writeTimerRef.current = null;
      }
      pendingStateRef.current = null;

      setInitialNavigationState(undefined);
      AsyncStorage.removeItem(NAVIGATION_STATE_KEY).catch((error) => {
        console.warn('Failed to clear navigation state:', error);
      });
    }
  }, [isAuthenticated]);

  // Save navigation state when it changes (debounced ~1s trailing). Runs as
  // an event handler (NavigationContainer onStateChange), never during render,
  // so writing the ref here is compiler-safe.
  const handleNavigationStateChange = useCallback(
    (state: NavigationState | undefined) => {
      if (!state || !userId) return;
      // Stash the latest state and (re)arm the trailing timer. Rapid
      // navigation coalesces into a single sanitize + serialize + write.
      pendingStateRef.current = state;
      if (writeTimerRef.current) {
        clearTimeout(writeTimerRef.current);
      }
      writeTimerRef.current = setTimeout(flushNavigationWrite, NAVIGATION_STATE_WRITE_DEBOUNCE_MS);
    },
    [userId, flushNavigationWrite]
  );

  return {
    isNavigationReady,
    initialNavigationState,
    handleNavigationStateChange,
    flushNavigationWrite,
  };
}
