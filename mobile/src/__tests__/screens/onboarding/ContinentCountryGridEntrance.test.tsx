/**
 * ContinentCountryGridScreen entrance runs exactly once, with the data present.
 *
 * The entrance (header fade -> card stagger) used to be keyed on the identity
 * of useStaggeredEntrance's startAnimation, which changes when
 * `animatedItemCount` goes 0 -> 8 as countries arrive. A cold cache therefore
 * played the header fade under the loading screen, then reset the header and
 * cards to opacity 0 and replayed it once data landed (~400ms of blank grid).
 */

import { act, render } from '@testing-library/react-native';
import { Animated } from 'react-native';

import type { OnboardingStackScreenProps } from '@navigation/types';
import { ContinentCountryGridScreen } from '@screens/onboarding/ContinentCountryGridScreen';
import { useOnboardingStore } from '@stores/onboardingStore';

import { createMockNavigation } from '../../utils/mockFactories';

type RegionResult = { data: { code: string; name: string }[]; isLoading: boolean };
let mockRegionResult: RegionResult = { data: [], isLoading: true };
jest.mock('@hooks/useCountries', () => ({
  useCountriesByRegion: () => mockRegionResult,
}));

jest.mock('@services/analytics', () => ({
  Analytics: { viewOnboardingCountries: jest.fn() },
}));

jest.mock('@components/ui', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories may only use require
  const { View } = require('react-native');
  return {
    CountryCard: () => <View />,
    GlassBackButton: () => <View />,
  };
});

const HEADER_FADE_MS = 300;

function countries(n: number) {
  return Array.from({ length: n }, (_, i) => ({ code: `C${i}`, name: `Country ${i}` }));
}

function headerFadeCount(spy: jest.SpyInstance): number {
  return spy.mock.calls.filter(([, cfg]) => cfg?.duration === HEADER_FADE_MS).length;
}

function renderGrid() {
  const navigation = createMockNavigation();
  const props = {
    navigation:
      navigation as unknown as OnboardingStackScreenProps<'ContinentCountryGrid'>['navigation'],
    route: {
      key: 'grid',
      name: 'ContinentCountryGrid',
      params: { region: 'Europe' },
    } as OnboardingStackScreenProps<'ContinentCountryGrid'>['route'],
  };
  const utils = render(<ContinentCountryGridScreen {...props} />);
  return {
    ...utils,
    rerenderGrid: () => utils.rerender(<ContinentCountryGridScreen {...props} />),
  };
}

describe('ContinentCountryGridScreen entrance', () => {
  let timingSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    useOnboardingStore.setState({
      selectedCountries: [],
      bucketListCountries: [],
      countryGridTooltipShown: true,
    });
    timingSpy = jest.spyOn(Animated, 'timing');
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('cold cache: does not play the entrance under the loading screen, then plays it once', () => {
    mockRegionResult = { data: [], isLoading: true };
    const { rerenderGrid } = renderGrid();
    expect(headerFadeCount(timingSpy)).toBe(0);

    mockRegionResult = { data: countries(12), isLoading: false };
    rerenderGrid();
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(headerFadeCount(timingSpy)).toBe(1);
  });

  it('warm cache: plays once at mount and does not restart on a data refresh', () => {
    mockRegionResult = { data: countries(12), isLoading: false };
    const { rerenderGrid } = renderGrid();
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(headerFadeCount(timingSpy)).toBe(1);

    // Background refetch: new array identity, and a different count.
    mockRegionResult = { data: countries(5), isLoading: false };
    rerenderGrid();
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(headerFadeCount(timingSpy)).toBe(1);
  });
});
