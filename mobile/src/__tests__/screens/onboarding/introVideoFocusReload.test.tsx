/**
 * Intro video screens must not reload their video synchronously on focus.
 *
 * Bug: ContinentIntroScreen and GuessWhereIntroScreen create their player with
 * `useVideoPlayer(source)` (which already loads the source), then a `focus`
 * listener called `player.replace(source)` again. On iOS `replace()` loads the
 * asset synchronously on the UI thread (expo-video VideoPlayer.types.d.ts:
 * "Use `replaceAsync` to load the asset asynchronously and avoid UI lags").
 * `focus` fires at the start of every push transition, so each continent
 * push stalled the UI thread mid-animation re-loading a source it already had.
 *
 * Contract:
 * - the first focus (source still loaded) only plays, never reloads
 * - after blur released the decoder (replace(null)), focus restores the
 *   source with `replaceAsync`, never the synchronous `replace`
 */

import { act } from '@testing-library/react-native';

import { render } from '../../utils/testUtils';
import { createMockNavigation } from '../../utils/mockFactories';

jest.mock('@hooks/useReducedMotion', () => ({
  useReducedMotion: jest.fn(() => false),
}));

import { ContinentIntroScreen } from '@screens/onboarding/ContinentIntroScreen';
import { GuessWhereIntroScreen } from '@screens/quiz/GuessWhereIntroScreen';
import { introVideo } from '@screens/quiz/sampleAssets';
import type { OnboardingStackScreenProps, RootStackScreenProps } from '@navigation/types';

const { useVideoPlayer } = jest.requireMock('expo-video');

type MockPlayer = {
  loop: boolean;
  muted: boolean;
  play: jest.Mock;
  pause: jest.Mock;
  replace: jest.Mock;
  replaceAsync: jest.Mock;
  addListener: jest.Mock;
};

/** One stable player per test, like the real `useVideoPlayer` (memoized on source). */
function installStablePlayer(): MockPlayer {
  const player: MockPlayer = {
    loop: false,
    muted: false,
    play: jest.fn(),
    pause: jest.fn(),
    replace: jest.fn(),
    replaceAsync: jest.fn(() => Promise.resolve()),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  };
  useVideoPlayer.mockImplementation((_source: unknown, setup?: (p: MockPlayer) => void) => {
    setup?.(player);
    return player;
  });
  return player;
}

function createFocusCapturingNavigation() {
  const listeners: Record<string, (() => void)[]> = { focus: [], blur: [] };
  const navigation = createMockNavigation();
  navigation.addListener = jest.fn((event: 'focus' | 'blur', cb: () => void) => {
    (listeners[event] ??= []).push(cb);
    return jest.fn();
  }) as unknown as typeof navigation.addListener;
  return {
    navigation,
    emitFocus: () => listeners.focus.forEach((cb) => cb()),
    emitBlur: () => listeners.blur.forEach((cb) => cb()),
  };
}

function renderContinentIntro(navigation: ReturnType<typeof createMockNavigation>) {
  const route = {
    key: 'test',
    name: 'ContinentIntro' as const,
    params: { region: 'Europe', regionIndex: 3 },
  };
  render(
    <ContinentIntroScreen
      navigation={
        navigation as unknown as OnboardingStackScreenProps<'ContinentIntro'>['navigation']
      }
      route={route as OnboardingStackScreenProps<'ContinentIntro'>['route']}
    />
  );
}

function renderGuessWhereIntro(navigation: ReturnType<typeof createMockNavigation>) {
  render(
    <GuessWhereIntroScreen
      navigation={navigation as unknown as RootStackScreenProps<'GuessWhereIntro'>['navigation']}
      route={{} as never}
    />
  );
}

const cases = [
  { name: 'ContinentIntroScreen', renderScreen: renderContinentIntro, source: expect.anything() },
  { name: 'GuessWhereIntroScreen', renderScreen: renderGuessWhereIntro, source: introVideo },
];

describe.each(cases)('$name focus handling', ({ renderScreen, source }) => {
  let player: MockPlayer;

  beforeEach(() => {
    player = installStablePlayer();
  });

  afterEach(() => {
    useVideoPlayer.mockReset();
    // Restore the jest.setup default factory behavior for later suites.
    useVideoPlayer.mockImplementation((_s: unknown, cb?: (p: unknown) => void) => {
      const p = {
        loop: false,
        muted: false,
        currentTime: 0,
        play: jest.fn(),
        pause: jest.fn(),
        replace: jest.fn(),
        addListener: jest.fn(() => ({ remove: jest.fn() })),
      };
      cb?.(p);
      return p;
    });
  });

  it('does not reload the already-loaded source on the initial focus', () => {
    const { navigation, emitFocus } = createFocusCapturingNavigation();
    renderScreen(navigation);
    player.play.mockClear();

    emitFocus();

    expect(player.replace).not.toHaveBeenCalled();
    expect(player.replaceAsync).not.toHaveBeenCalled();
    expect(player.play).toHaveBeenCalled();
  });

  it('restores a released source with replaceAsync, never the sync replace', async () => {
    const { navigation, emitFocus, emitBlur } = createFocusCapturingNavigation();
    renderScreen(navigation);
    emitFocus();

    emitBlur();
    expect(player.replace).toHaveBeenCalledWith(null);
    player.replace.mockClear();
    player.play.mockClear();

    await act(async () => {
      emitFocus();
    });

    expect(player.replace).not.toHaveBeenCalled();
    expect(player.replaceAsync).toHaveBeenCalledTimes(1);
    expect(player.replaceAsync).toHaveBeenCalledWith(source);
    expect(player.play).toHaveBeenCalled();
  });

  it('re-releases if blurred again before the async restore resolves', async () => {
    const { navigation, emitFocus, emitBlur } = createFocusCapturingNavigation();
    renderScreen(navigation);
    emitFocus();
    emitBlur();

    let resolveLoad: () => void = () => {};
    player.replaceAsync.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveLoad = resolve;
        })
    );
    emitFocus();
    emitBlur();
    player.replace.mockClear();
    player.play.mockClear();

    await act(async () => {
      resolveLoad();
    });

    expect(player.replace).toHaveBeenCalledWith(null);
    expect(player.play).not.toHaveBeenCalled();
  });
});
