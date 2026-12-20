/**
 * EntryFormScreen must not fetch the trip's full entry list on mount.
 *
 * The list was only read for `tripEntries.length` at submit time (free-tier
 * 10-entries-per-trip gate), but `useEntries(tripId)` fired a separate,
 * non-paginated GET /trips/:id/entries during the push animation for every
 * user - including premium users and edits, which never read it. The count is
 * now resolved lazily at submit (cache-first), only for free users creating.
 */

import { act, fireEvent, render, screen, waitFor } from '../utils/testUtils';
import {
  createMockEntryWithPlace,
  createMockNavigation,
  createMockTrip,
} from '../utils/mockFactories';
import { EntryFormScreen } from '@screens/entries/EntryFormScreen';
import type { TripsStackScreenProps } from '@navigation/types';
import { api } from '@services/api';
import * as useEntriesModule from '@hooks/useEntries';
import * as useTripsModule from '@hooks/useTrips';

let mockIsPremium = false;
const mockShowPaywallIfNeeded = jest.fn(
  (_feature: string, count?: number) => mockIsPremium || (count ?? 0) < 10
);

jest.mock('@hooks/usePremiumGate', () => ({
  usePremiumGate: () => ({
    isPremium: mockIsPremium,
    checkAccess: jest.fn(),
    showPaywallIfNeeded: mockShowPaywallIfNeeded,
  }),
}));

const mockGet = api.get as jest.Mock;
const ENTRIES_URL = '/trips/trip-123/entries';

function entriesRequests() {
  return mockGet.mock.calls.filter(([url]) => url === ENTRIES_URL);
}

function rawEntries(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `e${i}`,
    trip_id: 'trip-123',
    type: 'experience',
    title: `Entry ${i}`,
    created_at: '2026-01-01',
  }));
}

function setup({ entryId }: { entryId?: string } = {}) {
  const createEntryMutate = jest.fn().mockResolvedValue({});
  jest.spyOn(useEntriesModule, 'useEntry').mockReturnValue({
    data: entryId ? createMockEntryWithPlace({ id: entryId }) : undefined,
    isLoading: false,
  } as unknown as ReturnType<typeof useEntriesModule.useEntry>);
  jest.spyOn(useTripsModule, 'useTrip').mockReturnValue({
    data: createMockTrip({ id: 'trip-123' }),
    isLoading: false,
  } as unknown as ReturnType<typeof useTripsModule.useTrip>);
  jest
    .spyOn(useEntriesModule, 'useCreateEntry')
    .mockReturnValue({ mutateAsync: createEntryMutate, isPending: false } as unknown as ReturnType<
      typeof useEntriesModule.useCreateEntry
    >);
  jest
    .spyOn(useEntriesModule, 'useUpdateEntry')
    .mockReturnValue({ mutateAsync: jest.fn(), isPending: false } as unknown as ReturnType<
      typeof useEntriesModule.useUpdateEntry
    >);

  const navigation =
    createMockNavigation() as unknown as TripsStackScreenProps<'EntryForm'>['navigation'];
  const route = {
    key: 'k',
    name: 'EntryForm',
    params: { tripId: 'trip-123', entryId },
  } as TripsStackScreenProps<'EntryForm'>['route'];

  render(<EntryFormScreen navigation={navigation} route={route} />);
  return { createEntryMutate, navigation };
}

async function fillAndSubmitExperience() {
  fireEvent.press(screen.getByTestId('entry-type-experience'));
  fireEvent.changeText(screen.getByTestId('entry-title-input'), 'Sunset walk');
  await act(async () => {
    fireEvent.press(screen.getByTestId('entry-save-button'));
  });
}

describe('EntryFormScreen entry-count fetch', () => {
  beforeEach(() => {
    mockIsPremium = false;
    mockGet.mockReset();
    mockShowPaywallIfNeeded.mockClear();
  });
  afterEach(() => jest.restoreAllMocks());

  it('does not fetch the full entry list on mount (free user, create)', async () => {
    mockGet.mockResolvedValue({ data: rawEntries(3) });
    setup();
    await act(async () => {});
    expect(entriesRequests()).toHaveLength(0);
  });

  it('does not fetch the full entry list on mount (premium user, create)', async () => {
    mockIsPremium = true;
    mockGet.mockResolvedValue({ data: rawEntries(3) });
    setup();
    await act(async () => {});
    expect(entriesRequests()).toHaveLength(0);
  });

  it('does not fetch the full entry list when editing', async () => {
    mockGet.mockResolvedValue({ data: rawEntries(3) });
    setup({ entryId: 'entry-1' });
    await act(async () => {});
    expect(entriesRequests()).toHaveLength(0);
  });

  it('free user at the limit: fetches the count at submit and shows the paywall', async () => {
    mockGet.mockResolvedValue({ data: rawEntries(10) });
    const { createEntryMutate } = setup();
    await fillAndSubmitExperience();

    await waitFor(() => expect(mockShowPaywallIfNeeded).toHaveBeenCalledWith('entries', 10));
    expect(entriesRequests()).toHaveLength(1);
    expect(createEntryMutate).not.toHaveBeenCalled();
  });

  it('free user under the limit: creates the entry', async () => {
    mockGet.mockResolvedValue({ data: rawEntries(3) });
    const { createEntryMutate } = setup();
    await fillAndSubmitExperience();

    await waitFor(() => expect(createEntryMutate).toHaveBeenCalledTimes(1));
    expect(mockShowPaywallIfNeeded).toHaveBeenCalledWith('entries', 3);
  });

  it('premium user: creates without fetching the entry list at all', async () => {
    mockIsPremium = true;
    mockGet.mockResolvedValue({ data: rawEntries(30) });
    const { createEntryMutate } = setup();
    await fillAndSubmitExperience();

    await waitFor(() => expect(createEntryMutate).toHaveBeenCalledTimes(1));
    expect(entriesRequests()).toHaveLength(0);
  });
});
