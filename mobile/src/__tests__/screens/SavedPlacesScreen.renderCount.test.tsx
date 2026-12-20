/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Render-count probe for SavedPlacesScreen multi-select.
 *
 * Once in select mode, toggling one entry must re-render only that entry's
 * EntryCard. Inline `onPress={() => handleEntryPress(item)}` closures gave every
 * card fresh props on every toggle, defeating EntryCard's React.memo.
 */

import { fireEvent, render, screen } from '../utils/testUtils';
import { createMockEntryWithPlace, createMockNavigation } from '../utils/mockFactories';
import SavedPlacesScreen from '@screens/trips/SavedPlacesScreen';
import type { TripsStackScreenProps } from '@navigation/types';
import * as useEntriesModule from '@hooks/useEntries';
import * as useTripsModule from '@hooks/useTrips';

const mockRenderCounts: Record<string, number> = {};

jest.mock('@components/entries', () => {
  const ReactLocal = require('react');
  const { Pressable, Text } = require('react-native');
  function MockEntryCard({
    entry,
    onPress,
    onLongPress,
  }: {
    entry: { id: string; title: string };
    onPress: () => void;
    onLongPress: () => void;
  }) {
    mockRenderCounts[entry.id] = (mockRenderCounts[entry.id] ?? 0) + 1;
    return ReactLocal.createElement(
      Pressable,
      { testID: `card-${entry.id}`, onPress, onLongPress },
      ReactLocal.createElement(Text, null, entry.title)
    );
  }
  return { EntryCard: ReactLocal.memo(MockEntryCard) };
});

jest.mock('@components/trips/MoveToTripSheet', () => ({
  MoveToTripSheet: () => null,
}));

const entries = ['e1', 'e2', 'e3', 'e4'].map((id) =>
  createMockEntryWithPlace({ id, title: id.toUpperCase() })
);

function resetCounts() {
  for (const k of Object.keys(mockRenderCounts)) delete mockRenderCounts[k];
}

describe('SavedPlacesScreen render counts', () => {
  beforeEach(() => {
    resetCounts();
    jest.spyOn(useTripsModule, 'useUncategorizedTrip').mockReturnValue({
      data: { id: 'uncat', entry_count: 4 },
      isLoading: false,
    } as unknown as ReturnType<typeof useTripsModule.useUncategorizedTrip>);
    jest.spyOn(useEntriesModule, 'useInfiniteEntries').mockReturnValue({
      data: { pages: [{ entries, nextOffset: null }], pageParams: [0] },
      isLoading: false,
      isRefetching: false,
      refetch: jest.fn(),
      error: null,
      fetchNextPage: jest.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    } as unknown as ReturnType<typeof useEntriesModule.useInfiniteEntries>);
  });
  afterEach(() => jest.restoreAllMocks());

  it('toggling one entry in select mode re-renders no other card', () => {
    const navigation =
      createMockNavigation() as unknown as TripsStackScreenProps<'SavedPlaces'>['navigation'];
    const route = {
      key: 'k',
      name: 'SavedPlaces',
    } as TripsStackScreenProps<'SavedPlaces'>['route'];
    render(<SavedPlacesScreen navigation={navigation} route={route} />);

    // Enter select mode with e1 selected
    fireEvent(screen.getByTestId('card-e1'), 'longPress');
    expect(screen.getByText('Move Selected (1) to Trip')).toBeTruthy();

    resetCounts();
    fireEvent.press(screen.getByTestId('card-e3'));

    expect(screen.getByText('Move Selected (2) to Trip')).toBeTruthy();
    // Only e3's checkbox changes; its EntryCard props (entry + stable handlers)
    // are unchanged, and no OTHER card may re-render either.
    const checked = screen
      .UNSAFE_getAllByType('Ionicons' as unknown as React.ComponentType)
      .filter((n) => n.props.name === 'checkmark-circle');
    expect(checked).toHaveLength(2);
    expect(mockRenderCounts).toEqual({});
  });
});
