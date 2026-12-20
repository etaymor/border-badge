/**
 * ProgressSummaryScreen stamp entrance must start hidden on the FIRST frame.
 *
 * Bug: the per-stamp Animated.Values lived in a ref populated by a useEffect
 * AFTER the first render, while render read
 * `stampAnimations.current[index] || new Animated.Value(1)`. So the first frame
 * drew every stamp fully visible, and the next re-render bound them to the real
 * values (still 0), making the stamps vanish and then pop back in. Reading a
 * ref during render is also unsafe under the React Compiler.
 */

import { Animated, StyleSheet } from 'react-native';
import { act } from '@testing-library/react-native';

import { render, screen } from '../../utils/testUtils';
import { createMockNavigation } from '../../utils/mockFactories';

import { ProgressSummaryScreen } from '@screens/onboarding/ProgressSummaryScreen';
import { useOnboardingStore } from '@stores/onboardingStore';

import type { OnboardingStackScreenProps } from '@navigation/types';

jest.mock('@hooks/useCountries', () => ({
  useCountries: () => ({ data: [], isLoading: false, error: null, refetch: jest.fn() }),
}));

jest.mock('@hooks/useReducedMotion', () => ({
  useReducedMotion: jest.fn(() => false),
}));

const navigation =
  createMockNavigation() as unknown as OnboardingStackScreenProps<'ProgressSummary'>['navigation'];
const route = {
  key: 'test',
  name: 'ProgressSummary',
} as OnboardingStackScreenProps<'ProgressSummary'>['route'];

/** Opacity of the Animated.View wrapping a stamp image. */
function stampOpacity(code: string): number | undefined {
  let node = screen.getByTestId(`progress-stamp-${code}`).parent;
  while (node) {
    const opacity = StyleSheet.flatten(node.props.style)?.opacity;
    if (typeof opacity === 'number') return opacity;
    node = node.parent;
  }
  return undefined;
}

describe('ProgressSummaryScreen stamp entrance', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    useOnboardingStore.setState({
      selectedCountries: ['FR', 'DE', 'ES'],
      homeCountry: null,
      motivationTags: [],
      personaTags: [],
    });
  });

  afterEach(() => {
    act(() => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
  });

  it('renders animated stamps hidden on the first frame (no visible-then-vanish flash)', () => {
    render(<ProgressSummaryScreen navigation={navigation} route={route} />);

    expect(stampOpacity('FR')).toBe(0);
    expect(stampOpacity('DE')).toBe(0);
    expect(stampOpacity('ES')).toBe(0);
  });

  it('keeps stamps hidden across a re-render before the pop, then springs each one in', () => {
    const springSpy = jest.spyOn(Animated, 'spring');
    const view = render(<ProgressSummaryScreen navigation={navigation} route={route} />);

    view.rerender(<ProgressSummaryScreen navigation={navigation} route={route} />);
    expect(stampOpacity('FR')).toBe(0);

    act(() => {
      jest.advanceTimersByTime(5000);
    });
    // Native-driver springs don't re-render the test host, so assert the pop
    // was started on the values that the first frame bound to.
    const stampSprings = springSpy.mock.calls.filter(
      ([, config]) => (config as { tension?: number }).tension === 100
    );
    expect(stampSprings).toHaveLength(3);
    stampSprings.forEach(([value]) => {
      expect(value).toBeInstanceOf(Animated.Value);
    });
    springSpy.mockRestore();
  });
});
