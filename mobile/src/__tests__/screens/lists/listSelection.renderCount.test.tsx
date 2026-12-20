/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Render-count probe for list entry selection (ListEdit + ListCreate).
 *
 * Toggling one entry must re-render only that entry's row. An inline
 * `onToggle={() => toggleEntry(item.id)}` gives every row a fresh prop on every
 * toggle, defeating the row's React.memo, so all rows re-render. Rows take a
 * stable `onToggle(id)` plus a boolean `selected` so the memo holds.
 */

import { fireEvent, render, screen } from '../../utils/testUtils';
import { createMockEntryWithPlace, createMockNavigation } from '../../utils/mockFactories';
import { ListEditScreen } from '@screens/lists/ListEditScreen';
import { ListCreateScreen } from '@screens/lists/ListCreateScreen';
import type { TripsStackScreenProps } from '@navigation/types';
import * as useEntriesModule from '@hooks/useEntries';
import * as useListsModule from '@hooks/useLists';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

const mockRenderCounts: Record<string, number> = {};

function mockMakeProbe() {
  const ReactLocal = require('react');
  const { Pressable, Text } = require('react-native');
  function Probe({
    entry,
    selected,
    onToggle,
  }: {
    entry: { id: string; title: string };
    selected: boolean;
    onToggle: (id: string) => void;
  }) {
    mockRenderCounts[entry.id] = (mockRenderCounts[entry.id] ?? 0) + 1;
    return ReactLocal.createElement(
      Pressable,
      { testID: `row-${entry.id}`, onPress: () => onToggle(entry.id) },
      ReactLocal.createElement(Text, null, `${entry.title}:${selected ? 'on' : 'off'}`)
    );
  }
  // memo so the probe measures whether STABLE props let the memo hold.
  return ReactLocal.memo(Probe);
}

jest.mock('@components/lists/ListEditEntryItem', () => ({ ListEditEntryItem: mockMakeProbe() }));
jest.mock('@components/lists/ListCreateEntryItem', () => ({
  ListCreateEntryItem: mockMakeProbe(),
}));

const entries = ['e1', 'e2', 'e3', 'e4'].map((id) =>
  createMockEntryWithPlace({ id, title: id.toUpperCase() })
);

function mockData() {
  jest.spyOn(useEntriesModule, 'useEntries').mockReturnValue({
    data: entries,
    isLoading: false,
  } as unknown as ReturnType<typeof useEntriesModule.useEntries>);
  jest.spyOn(useListsModule, 'useList').mockReturnValue({
    data: {
      id: 'list-1',
      trip_id: 'trip-1',
      owner_id: 'u1',
      name: 'My List',
      slug: 'my-list',
      description: null,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
      entries: [{ id: 'le1', entry_id: 'e1', position: 0, created_at: '2026-01-01' }],
    },
    isLoading: false,
  } as unknown as ReturnType<typeof useListsModule.useList>);
  const mutation = { mutateAsync: jest.fn() };
  jest
    .spyOn(useListsModule, 'useUpdateList')
    .mockReturnValue(mutation as unknown as ReturnType<typeof useListsModule.useUpdateList>);
  jest
    .spyOn(useListsModule, 'useUpdateListEntries')
    .mockReturnValue(mutation as unknown as ReturnType<typeof useListsModule.useUpdateListEntries>);
  jest
    .spyOn(useListsModule, 'useCreateList')
    .mockReturnValue(mutation as unknown as ReturnType<typeof useListsModule.useCreateList>);
}

function resetCounts() {
  for (const k of Object.keys(mockRenderCounts)) delete mockRenderCounts[k];
}

describe('list selection render counts', () => {
  beforeEach(() => {
    resetCounts();
    mockData();
  });
  afterEach(() => jest.restoreAllMocks());

  it('ListEdit: toggling one entry re-renders only that row', () => {
    const navigation =
      createMockNavigation() as unknown as TripsStackScreenProps<'ListEdit'>['navigation'];
    const route = {
      key: 'k',
      name: 'ListEdit',
      params: { listId: 'list-1', tripId: 'trip-1' },
    } as TripsStackScreenProps<'ListEdit'>['route'];
    render(<ListEditScreen navigation={navigation} route={route} />);
    expect(screen.getByText('E2:off')).toBeTruthy();

    resetCounts();
    fireEvent.press(screen.getByTestId('row-e2'));

    expect(screen.getByText('E2:on')).toBeTruthy();
    expect(mockRenderCounts).toEqual({ e2: 1 });
  });

  it('ListEdit: typing in the name input re-renders no rows', () => {
    const navigation =
      createMockNavigation() as unknown as TripsStackScreenProps<'ListEdit'>['navigation'];
    const route = {
      key: 'k',
      name: 'ListEdit',
      params: { listId: 'list-1', tripId: 'trip-1' },
    } as TripsStackScreenProps<'ListEdit'>['route'];
    render(<ListEditScreen navigation={navigation} route={route} />);

    resetCounts();
    fireEvent.changeText(screen.getByTestId('list-name-input'), 'Renamed');

    expect(mockRenderCounts).toEqual({});
  });

  it('ListCreate: toggling one entry re-renders only that row', () => {
    const navigation =
      createMockNavigation() as unknown as TripsStackScreenProps<'ListCreate'>['navigation'];
    const route = {
      key: 'k',
      name: 'ListCreate',
      params: { tripId: 'trip-1' },
    } as TripsStackScreenProps<'ListCreate'>['route'];
    render(<ListCreateScreen navigation={navigation} route={route} />);
    expect(screen.getByText('E3:on')).toBeTruthy();

    resetCounts();
    fireEvent.press(screen.getByTestId('row-e3'));

    expect(screen.getByText('E3:off')).toBeTruthy();
    expect(mockRenderCounts).toEqual({ e3: 1 });

    // A second toggle (selection state is no longer the derived "all" default)
    resetCounts();
    fireEvent.press(screen.getByTestId('row-e1'));
    expect(screen.getByText('E1:off')).toBeTruthy();
    expect(mockRenderCounts).toEqual({ e1: 1 });
  });

  it('real row components are memoized', () => {
    const { ListEditEntryItem } = jest.requireActual('@components/lists/ListEditEntryItem');
    const { ListCreateEntryItem } = jest.requireActual('@components/lists/ListCreateEntryItem');
    const memoType = Symbol.for('react.memo');
    expect(ListEditEntryItem.$$typeof).toBe(memoType);
    expect(ListCreateEntryItem.$$typeof).toBe(memoType);
  });
});
