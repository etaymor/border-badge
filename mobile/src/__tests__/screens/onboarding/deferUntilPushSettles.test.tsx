/**
 * Work that disrupts a push (keyboard raise, the ATT system alert) waits for
 * the push to settle.
 *
 * The onboarding blank-stack (react-native-screen-transitions 3.2.1) emits no
 * `transitionEnd` event (BlankStackNavigationEventMap is `{}`), so the screens
 * watch the library's own transition progress via `useScreenAnimation`, with a
 * timer ceiling. Here the progress shared value is driven by hand.
 */

import { act, render, screen } from '@testing-library/react-native';
import { Platform, TextInput } from 'react-native';
import { useAnimatedReaction } from 'react-native-reanimated';
import { requestTrackingPermissionsAsync } from 'expo-tracking-transparency';

import { PUSH_SETTLED_MAX_WAIT_MS, PUSH_SETTLED_PROGRESS } from '@hooks/useAfterPushTransition';
import type { OnboardingStackScreenProps } from '@navigation/types';
import { EmotionalHookScreen } from '@screens/onboarding/EmotionalHookScreen';
import { NameEntryScreen } from '@screens/onboarding/NameEntryScreen';
import { useAuthStore } from '@stores/authStore';

import { createMockNavigation } from '../../utils/mockFactories';

const mockProgress = { value: { current: { progress: 0 } } };
jest.mock('react-native-screen-transitions', () => ({
  useScreenAnimation: () => mockProgress,
}));

jest.mock('expo-tracking-transparency', () => ({
  requestTrackingPermissionsAsync: jest.fn(() => Promise.resolve({ status: 'denied' })),
}));
jest.mock('react-native-fbsdk-next', () => ({
  Settings: { setAdvertiserTrackingEnabled: jest.fn() },
}));
jest.mock('@services/analytics', () => ({
  Analytics: { viewOnboardingName: jest.fn(), viewOnboardingEmotionalHook: jest.fn() },
}));

// One hook instance per test: keep the latest worklets and the last prepared
// value, as Reanimated does across re-renders.
const UNSET = Symbol('unset');
let latestReaction: { prepare: () => unknown; react: (v: unknown, prev: unknown) => void } | null =
  null;
let lastPrepared: unknown = UNSET;

/** Re-run the registered reaction against the current shared values. */
function pumpReactions() {
  if (!latestReaction) return;
  const next = latestReaction.prepare();
  if (next !== lastPrepared) {
    const prev = lastPrepared;
    lastPrepared = next;
    latestReaction.react(next, prev);
  }
}

function setProgress(p: number) {
  mockProgress.value.current.progress = p;
  act(() => {
    pumpReactions();
  });
}

const focusSpy = TextInput.prototype.focus as unknown as jest.Mock;

describe('defer until the push settles', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    jest.clearAllMocks();
    latestReaction = null;
    lastPrepared = UNSET;
    mockProgress.value.current.progress = 0;
    (useAnimatedReaction as jest.Mock).mockImplementation(
      (prepare: () => unknown, react: (v: unknown, prev: unknown) => void) => {
        latestReaction = { prepare, react };
        if (lastPrepared === UNSET) {
          lastPrepared = prepare();
          react(lastPrepared, null);
        }
      }
    );
  });

  afterEach(() => {
    (useAnimatedReaction as jest.Mock).mockReset();
    jest.useRealTimers();
  });

  describe('NameEntryScreen', () => {
    function renderName() {
      const navigation =
        createMockNavigation() as unknown as OnboardingStackScreenProps<'NameEntry'>['navigation'];
      render(
        <NameEntryScreen
          navigation={navigation}
          route={
            { key: 'n', name: 'NameEntry' } as OnboardingStackScreenProps<'NameEntry'>['route']
          }
        />
      );
    }

    it('does not autoFocus (which raises the keyboard during the push)', () => {
      renderName();
      expect(screen.getByTestId('name-entry-input').props.autoFocus).toBeFalsy();
      expect(focusSpy).not.toHaveBeenCalled();
    });

    it('focuses the input once the push has settled', () => {
      renderName();
      setProgress(0.5);
      expect(focusSpy).not.toHaveBeenCalled();
      setProgress(PUSH_SETTLED_PROGRESS);
      expect(focusSpy).toHaveBeenCalledTimes(1);
      // Never again (e.g. the timer ceiling firing afterwards).
      act(() => {
        jest.advanceTimersByTime(PUSH_SETTLED_MAX_WAIT_MS * 2);
      });
      expect(focusSpy).toHaveBeenCalledTimes(1);
    });

    it('falls back to the timer ceiling if progress never reports', () => {
      renderName();
      act(() => {
        jest.advanceTimersByTime(PUSH_SETTLED_MAX_WAIT_MS - 1);
      });
      expect(focusSpy).not.toHaveBeenCalled();
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(focusSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('EmotionalHookScreen ATT prompt', () => {
    const originalOS = Platform.OS;
    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' });
      useAuthStore.setState({ session: { user: { id: 'u1' } } as never });
    });
    afterEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
    });

    function renderHook() {
      const navigation =
        createMockNavigation() as unknown as OnboardingStackScreenProps<'EmotionalHook'>['navigation'];
      render(
        <EmotionalHookScreen
          navigation={navigation}
          route={
            {
              key: 'e',
              name: 'EmotionalHook',
            } as OnboardingStackScreenProps<'EmotionalHook'>['route']
          }
        />
      );
    }

    it('does not request tracking permission mid-push', () => {
      renderHook();
      setProgress(0.5);
      expect(requestTrackingPermissionsAsync).not.toHaveBeenCalled();
    });

    it('requests tracking permission once the push has settled', () => {
      renderHook();
      setProgress(PUSH_SETTLED_PROGRESS);
      expect(requestTrackingPermissionsAsync).toHaveBeenCalledTimes(1);
    });
  });
});
