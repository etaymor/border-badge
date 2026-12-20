/**
 * DreamsScreen jank regressions.
 *
 * 1. A search keystroke must not rebuild code Sets or re-sort the country list
 *    (it used to run two localeCompare sorts over ~228 countries per key).
 * 2. Adding a dream fades the card out, then fires the (optimistic) mutation.
 *    The optimistic cache write lands asynchronously (onMutate awaits
 *    cancelQueries), so resetting the card to opacity 1 right after calling
 *    mutate flashed it back in its OLD slot for at least a frame. The card must
 *    stay hidden until the list has actually moved it, and must come back if
 *    the mutation fails or settles without moving it.
 */

import { Animated } from 'react-native';
import { act, fireEvent, render, screen } from '../utils/testUtils';
import {
  createMockCountry,
  createMockNavigation,
  createMockUserCountry,
} from '../utils/mockFactories';

import { DreamsScreen } from '@screens/DreamsScreen';
import * as useCountriesModule from '@hooks/useCountries';
import * as useUserCountriesModule from '@hooks/useUserCountries';

import type { Country } from '@hooks/useCountries';
import type { UserCountry } from '@hooks/useUserCountries';
import type { DreamsStackScreenProps } from '@navigation/types';

const mockNavigation =
  createMockNavigation() as unknown as DreamsStackScreenProps<'DreamsHome'>['navigation'];
const mockRoute = {
  key: 'test',
  name: 'DreamsHome',
} as DreamsStackScreenProps<'DreamsHome'>['route'];

function mockHooks({
  countries,
  userCountries,
  addMutate = jest.fn(),
  removeMutate = jest.fn(),
}: {
  countries: Country[];
  userCountries: UserCountry[];
  addMutate?: jest.Mock;
  removeMutate?: jest.Mock;
}) {
  jest.spyOn(useCountriesModule, 'useCountries').mockReturnValue({
    data: countries,
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useCountriesModule.useCountries>);
  jest.spyOn(useUserCountriesModule, 'useUserCountries').mockReturnValue({
    data: userCountries,
    isLoading: false,
  } as ReturnType<typeof useUserCountriesModule.useUserCountries>);
  jest.spyOn(useUserCountriesModule, 'useAddUserCountry').mockReturnValue({
    mutate: addMutate,
  } as unknown as ReturnType<typeof useUserCountriesModule.useAddUserCountry>);
  jest.spyOn(useUserCountriesModule, 'useRemoveUserCountry').mockReturnValue({
    mutate: removeMutate,
  } as unknown as ReturnType<typeof useUserCountriesModule.useRemoveUserCountry>);
}

/**
 * The exit fade runs on the native driver, which never advances the JS value
 * under Jest, so observe the reset itself: setValue calls on Animated values.
 */
function spySetValue() {
  return jest.spyOn(Animated.Value.prototype, 'setValue');
}

/** True when the card's scale/opacity/translateY were reset (1, 1, 0) in order. */
function cardWasRestored(setValue: jest.SpyInstance): boolean {
  return setValue.mock.calls
    .map(([v]) => v)
    .join(',')
    .includes('1,1,0');
}

const COUNTRIES = [
  createMockCountry({ code: 'JP', name: 'Japan' }),
  createMockCountry({ code: 'CI', name: "Côte d'Ivoire" }),
  createMockCountry({ code: 'CA', name: 'Canada' }),
  createMockCountry({ code: 'FR', name: 'France' }),
  createMockCountry({ code: 'CU', name: 'Cuba' }),
];

describe('DreamsScreen jank', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('search', () => {
    it('does not sort (localeCompare) on a search keystroke', () => {
      mockHooks({ countries: COUNTRIES, userCountries: [] });
      render(<DreamsScreen navigation={mockNavigation} route={mockRoute} />);
      const localeCompare = jest.spyOn(String.prototype, 'localeCompare');

      fireEvent.changeText(screen.getByPlaceholderText('Type Country'), 'c');

      expect(localeCompare).not.toHaveBeenCalled();
    });

    it('keeps dreams first and each group in name order while filtering', () => {
      mockHooks({
        countries: COUNTRIES,
        userCountries: [createMockUserCountry({ country_code: 'CU', status: 'wishlist' })],
      });
      render(<DreamsScreen navigation={mockNavigation} route={mockRoute} />);

      fireEvent.changeText(screen.getByPlaceholderText('Type Country'), 'c');

      const order = screen
        .getAllByTestId(/^country-card-[A-Z]{2}$/)
        .map((n) => (n.props.testID as string).slice(-2));
      expect(order).toEqual(['CU', 'CA', 'CI', 'FR']);
    });
  });

  describe('add-to-dreams exit', () => {
    it('keeps the card hidden after mutate until the list has moved it', () => {
      const addMutate = jest.fn();
      mockHooks({ countries: COUNTRIES, userCountries: [], addMutate });
      const view = render(<DreamsScreen navigation={mockNavigation} route={mockRoute} />);
      const setValue = spySetValue();

      fireEvent.press(screen.getByTestId('country-card-wishlist-JP'));
      act(() => {
        jest.advanceTimersByTime(150 + 250);
      });
      expect(addMutate).toHaveBeenCalledTimes(1);

      // Optimistic cache write has not landed yet: JP is still in its old slot
      // and must not be reset to full opacity / scale there.
      expect(setValue).not.toHaveBeenCalled();

      // The cache update lands; JP re-sorts into the dreams section
      mockHooks({
        countries: COUNTRIES,
        userCountries: [createMockUserCountry({ country_code: 'JP', status: 'wishlist' })],
        addMutate,
      });
      act(() => {
        view.rerender(<DreamsScreen navigation={mockNavigation} route={mockRoute} />);
      });

      expect(cardWasRestored(setValue)).toBe(true);
    });

    it('brings the card back in place if the mutation fails', () => {
      const addMutate = jest.fn((_vars, options) => options?.onError?.(new Error('x')));
      mockHooks({ countries: COUNTRIES, userCountries: [], addMutate });
      render(<DreamsScreen navigation={mockNavigation} route={mockRoute} />);
      const setValue = spySetValue();

      fireEvent.press(screen.getByTestId('country-card-wishlist-JP'));
      act(() => {
        jest.advanceTimersByTime(150 + 250);
      });

      expect(cardWasRestored(setValue)).toBe(true);
      expect(screen.getByText('Failed to add Japan to dreams')).toBeTruthy();
    });

    it('never leaves the card hidden once the mutation settles', () => {
      // e.g. Undo lands in the same batch as the add: no status change at all
      const addMutate = jest.fn();
      mockHooks({ countries: COUNTRIES, userCountries: [], addMutate });
      render(<DreamsScreen navigation={mockNavigation} route={mockRoute} />);
      const setValue = spySetValue();

      fireEvent.press(screen.getByTestId('country-card-wishlist-JP'));
      act(() => {
        jest.advanceTimersByTime(150 + 250);
      });
      act(() => {
        addMutate.mock.calls[0][1].onSettled();
      });

      expect(cardWasRestored(setValue)).toBe(true);
    });
  });
});
