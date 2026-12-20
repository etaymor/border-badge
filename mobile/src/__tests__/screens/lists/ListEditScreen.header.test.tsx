/**
 * ListEditScreen header stability.
 *
 * VirtualizedList renders a function `ListHeaderComponent` as `<Header />`, so a
 * header built with `useCallback(() => <View>...</View>, [name, ...])` is a NEW
 * component type on every keystroke: React unmounts the old header subtree
 * (including the focused TextInput) and mounts a fresh one. On device that
 * drops focus / the keyboard mid-typing. The header inputs must keep the same
 * host instance across edits.
 */

import { fireEvent, render, screen } from '../../utils/testUtils';
import { createMockEntryWithPlace, createMockNavigation } from '../../utils/mockFactories';
import { ListEditScreen } from '@screens/lists/ListEditScreen';
import type { TripsStackScreenProps } from '@navigation/types';
import * as useEntriesModule from '@hooks/useEntries';
import * as useListsModule from '@hooks/useLists';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

const entries = [
  createMockEntryWithPlace({ id: 'e1', title: 'One' }),
  createMockEntryWithPlace({ id: 'e2', title: 'Two' }),
];

const list = {
  id: 'list-1',
  trip_id: 'trip-1',
  owner_id: 'u1',
  name: 'My List',
  slug: 'my-list',
  description: null,
  created_at: '2026-01-01',
  updated_at: '2026-01-01',
  entries: [{ id: 'le1', entry_id: 'e1', position: 0, created_at: '2026-01-01' }],
};

function setup() {
  jest.spyOn(useListsModule, 'useList').mockReturnValue({
    data: list,
    isLoading: false,
  } as unknown as ReturnType<typeof useListsModule.useList>);
  jest
    .spyOn(useListsModule, 'useUpdateList')
    .mockReturnValue({ mutateAsync: jest.fn() } as unknown as ReturnType<
      typeof useListsModule.useUpdateList
    >);
  jest
    .spyOn(useListsModule, 'useUpdateListEntries')
    .mockReturnValue({ mutateAsync: jest.fn() } as unknown as ReturnType<
      typeof useListsModule.useUpdateListEntries
    >);
  jest.spyOn(useEntriesModule, 'useEntries').mockReturnValue({
    data: entries,
    isLoading: false,
  } as unknown as ReturnType<typeof useEntriesModule.useEntries>);

  const navigation =
    createMockNavigation() as unknown as TripsStackScreenProps<'ListEdit'>['navigation'];
  const route = {
    key: 'k',
    name: 'ListEdit',
    params: { listId: 'list-1', tripId: 'trip-1' },
  } as TripsStackScreenProps<'ListEdit'>['route'];

  return render(<ListEditScreen navigation={navigation} route={route} />);
}

describe('ListEditScreen header', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps the same name TextInput instance while typing', () => {
    setup();
    const before = screen.getByTestId('list-name-input');
    fireEvent.changeText(before, 'My List!');
    const after = screen.getByTestId('list-name-input');
    expect(after.props.value).toBe('My List!');
    expect(after === before).toBe(true);
  });

  it('keeps the same description TextInput instance when a row is toggled', () => {
    setup();
    const before = screen.getByTestId('list-description-input');
    fireEvent.press(screen.getByText('Two'));
    expect(screen.getByText('SELECT ENTRIES (2 selected)')).toBeTruthy();
    expect(screen.getByTestId('list-description-input') === before).toBe(true);
  });
});
