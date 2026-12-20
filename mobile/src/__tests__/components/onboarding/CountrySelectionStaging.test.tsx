/**
 * CountrySelectionScreen stages the celebration across frames.
 *
 * A tap used to do everything in one JS tick: keyboard dismiss, ~5 setStates,
 * the persisted store write, mounting a <Modal> with the full-screen
 * CelebrationOverlay, AND starting the celebration springs - so the first
 * frames of the animation were eaten by the mount. On completion, hiding the
 * modal and pushing the next screen also landed in one frame.
 *
 * Now: tap -> mount overlay (invisible, opacity 0); next frame -> start the
 * celebration; after that -> the store write. Completion -> hide the modal;
 * next frame -> navigate. The input stays disabled throughout (iOS restores
 * focus to an editable TextInput when a Modal closes - see f289e834).
 */

import { act, fireEvent, render, screen } from '@testing-library/react-native';

import CountrySelectionScreen, {
  type CountrySelectionConfig,
} from '@components/onboarding/CountrySelectionScreen';

const mockCountries = [
  { code: 'US', name: 'United States', region: 'Americas' },
  { code: 'DE', name: 'Germany', region: 'Europe' },
];
jest.mock('@hooks/useCountries', () => ({
  useCountries: () => ({
    data: mockCountries,
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  }),
}));

let mockOnCelebrationDone: (() => void) | null = null;
const mockPlayCelebration = jest.fn((onComplete: () => void) => {
  mockOnCelebrationDone = onComplete;
});
jest.mock('@hooks/useCountrySelectionAnimations', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories may only use require
  const { Animated: A } = require('react-native');
  const v = (n: number) => new A.Value(n);
  const refs = {
    titleOpacity: v(1),
    titleTranslate: v(0),
    searchOpacity: v(1),
    searchTranslate: v(0),
    buttonOpacity: v(1),
    dropdownOpacity: v(1),
    dropdownTranslate: v(0),
    pinOpacity: v(1),
    pinScale: v(1),
    pinBounce: v(0),
    selectionScale: v(0),
    selectionOpacity: v(0),
    flagScale: v(0.5),
    flagRotate: v(0),
    rippleScale: v(0),
    rippleOpacity: v(0),
    sparkleScale: v(0),
    sparkleRotate: v(0),
  };
  return {
    useCountrySelectionAnimations: () => ({
      refs,
      animateDropdown: jest.fn(),
      playCelebration: mockPlayCelebration,
    }),
  };
});

jest.mock('@components/onboarding/CelebrationOverlay', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories may only use require
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="celebration-overlay" /> };
});

jest.mock('@components/ui', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories may only use require
  const { Text, TouchableOpacity } = require('react-native');
  return {
    Text,
    StampCard: ({ code, onPress }: { code: string; onPress: () => void }) => (
      <TouchableOpacity testID={`stamp-${code}`} onPress={onPress} />
    ),
  };
});

jest.mock('@react-navigation/native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories may only use require
  const { useEffect } = require('react');
  return {
    ...jest.requireActual('@react-navigation/native'),
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  };
});

const FRAME_MS = 16;

function renderScreen() {
  const onCountrySelect = jest.fn();
  const onNavigateNext = jest.fn();
  const config: CountrySelectionConfig = {
    backgroundColor: '#fff',
    title: 'Where do you live?',
    celebrationType: 'home',
    stampSuggestions: ['US', 'DE'],
    onCountrySelect,
    getCurrentSelection: () => null,
    onNavigateNext,
    testIdPrefix: 'home-country',
  };
  render(<CountrySelectionScreen config={config} />);
  return { onCountrySelect, onNavigateNext };
}

describe('CountrySelectionScreen celebration staging', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    jest.clearAllMocks();
    mockOnCelebrationDone = null;
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('mounts the overlay on tap but starts the celebration and the store write later', () => {
    const { onCountrySelect } = renderScreen();

    fireEvent.press(screen.getByTestId('stamp-US'));

    expect(screen.getByTestId('celebration-overlay')).toBeTruthy();
    expect(mockPlayCelebration).not.toHaveBeenCalled();
    expect(onCountrySelect).not.toHaveBeenCalled();
    // The search input is disabled in the same tick (iOS focus restoration).
    expect(screen.getByTestId('home-country-search').props.editable).toBe(false);

    act(() => {
      jest.advanceTimersByTime(FRAME_MS);
    });
    expect(mockPlayCelebration).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(FRAME_MS);
    });
    expect(onCountrySelect).toHaveBeenCalledWith(mockCountries[0]);
  });

  it('hides the modal on completion and navigates on the following frame', () => {
    const { onNavigateNext, onCountrySelect } = renderScreen();
    fireEvent.press(screen.getByTestId('stamp-US'));
    act(() => {
      jest.advanceTimersByTime(FRAME_MS * 2);
    });

    act(() => {
      mockOnCelebrationDone?.();
    });
    expect(screen.queryByTestId('celebration-overlay')).toBeNull();
    expect(onNavigateNext).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(FRAME_MS);
    });
    expect(onNavigateNext).toHaveBeenCalledTimes(1);
    expect(onCountrySelect).toHaveBeenCalledTimes(1);
  });

  it('a skip before the deferred write still commits the selection before navigating', () => {
    const { onNavigateNext, onCountrySelect } = renderScreen();
    fireEvent.press(screen.getByTestId('stamp-DE'));
    // Completion arrives (e.g. reduce motion runs it synchronously) before the write.
    act(() => {
      jest.advanceTimersByTime(FRAME_MS);
    });
    act(() => {
      mockOnCelebrationDone?.();
    });
    act(() => {
      jest.advanceTimersByTime(FRAME_MS * 3);
    });
    expect(onCountrySelect).toHaveBeenCalledTimes(1);
    expect(onCountrySelect).toHaveBeenCalledWith(mockCountries[1]);
    expect(onNavigateNext).toHaveBeenCalledTimes(1);
    const selectOrder = onCountrySelect.mock.invocationCallOrder[0];
    const navOrder = onNavigateNext.mock.invocationCallOrder[0];
    expect(selectOrder).toBeLessThan(navOrder);
  });
});
