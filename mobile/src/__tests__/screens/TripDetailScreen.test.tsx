/**
 * TripDetailScreen mount-time stability: nothing heavy or flickery should mount
 * during the push transition.
 */
import { render, screen } from '../utils/testUtils';
import { createMockNavigation, createMockTripWithTags } from '../utils/mockFactories';
import { TripDetailScreen } from '@screens/trips/TripDetailScreen';
import type { TripsStackScreenProps } from '@navigation/types';
import * as useTripsModule from '@hooks/useTrips';
import * as useEntriesModule from '@hooks/useEntries';
import * as useListsModule from '@hooks/useLists';
import * as useUserCountriesModule from '@hooks/useUserCountries';
import * as useCountryPhotoInfoModule from '@hooks/useCountryPhotoInfo';

// Counts mounts so a remount (new component identity) is observable.
const mockCalloutMounts = jest.fn();
jest.mock('@components/share/ShareExtensionCallout', () => {
  const { useEffect } = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  return {
    ShareExtensionCallout: () => {
      useEffect(() => {
        mockCalloutMounts();
      }, []);
      return <Text>share-callout</Text>;
    },
  };
});

const mockNavigation =
  createMockNavigation() as unknown as TripsStackScreenProps<'TripDetail'>['navigation'];
const route = {
  key: 'test',
  name: 'TripDetail',
  params: { tripId: 'trip-1' },
} as TripsStackScreenProps<'TripDetail'>['route'];

function mockHooks(
  photoInfo: Partial<ReturnType<typeof useCountryPhotoInfoModule.useCountryPhotoInfo>>,
  tripOverrides: Partial<useTripsModule.TripWithTags> = {},
  entriesOverrides: Record<string, unknown> = {}
) {
  jest.spyOn(useTripsModule, 'useTrip').mockReturnValue({
    data: createMockTripWithTags({
      id: 'trip-1',
      name: 'Tokyo Trip',
      country_code: 'JP',
      ...tripOverrides,
    }),
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useTripsModule.useTrip>);
  jest.spyOn(useTripsModule, 'useDeleteTrip').mockReturnValue({
    mutateAsync: jest.fn(),
  } as unknown as ReturnType<typeof useTripsModule.useDeleteTrip>);
  jest.spyOn(useTripsModule, 'useRestoreTrip').mockReturnValue({
    mutateAsync: jest.fn(),
  } as unknown as ReturnType<typeof useTripsModule.useRestoreTrip>);
  jest.spyOn(useEntriesModule, 'useInfiniteEntries').mockReturnValue({
    data: { pages: [{ entries: [] }], pageParams: [] },
    isLoading: false,
    fetchNextPage: jest.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    ...entriesOverrides,
  } as unknown as ReturnType<typeof useEntriesModule.useInfiniteEntries>);
  jest.spyOn(useListsModule, 'useTripLists').mockReturnValue({
    data: [],
  } as unknown as ReturnType<typeof useListsModule.useTripLists>);
  jest.spyOn(useUserCountriesModule, 'useUserCountries').mockReturnValue({
    data: [],
  } as unknown as ReturnType<typeof useUserCountriesModule.useUserCountries>);
  jest.spyOn(useCountryPhotoInfoModule, 'useCountryPhotoInfo').mockReturnValue({
    hasPhotos: false,
    tripCount: 0,
    isLoading: false,
    isLoaded: true,
    hasInitialImport: false,
    ...photoInfo,
  });
}

describe('TripDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not mount the share tutorial sheet (or its video player) while hidden', () => {
    const { useVideoPlayer } = jest.requireMock('expo-video');
    mockHooks({});

    render(<TripDetailScreen navigation={mockNavigation} route={route} />);

    expect(screen.getByText('Tokyo Trip')).toBeTruthy();
    expect(useVideoPlayer).not.toHaveBeenCalled();
  });

  it('does not show the photo import button before photo info has loaded', () => {
    mockHooks({ isLoading: true, isLoaded: false, hasInitialImport: false });

    render(<TripDetailScreen navigation={mockNavigation} route={route} />);

    expect(screen.queryByTestId('trip-photo-import-button')).toBeNull();
  });

  it('shows the photo import button once loaded with no prior import', () => {
    mockHooks({ isLoaded: true, hasInitialImport: false });

    render(<TripDetailScreen navigation={mockNavigation} route={route} />);

    expect(screen.getByTestId('trip-photo-import-button')).toBeTruthy();
  });

  it('opts in to the list-cache placeholder so the push shows no spinner', () => {
    mockHooks({});

    render(<TripDetailScreen navigation={mockNavigation} route={route} />);

    expect(useTripsModule.useTrip).toHaveBeenCalledWith('trip-1', { placeholderFromList: true });
  });

  it('shows the display cover (entry-photo fallback) when no cover is set', () => {
    mockHooks(
      {},
      {
        cover_image_url: undefined,
        display_cover_url: 'https://x/storage/v1/object/public/media/u/photo_thumb.jpg',
        cover_thumbnail_url: 'https://x/storage/v1/render/image/public/media/u/photo_thumb.jpg',
      }
    );

    render(<TripDetailScreen navigation={mockNavigation} route={route} />);

    const hero = screen.getByTestId('trip-detail-cover-image');
    expect(hero.props.source).toEqual([
      expect.objectContaining({
        uri: 'https://x/storage/v1/object/public/media/u/photo_thumb.jpg',
      }),
    ]);
  });

  it('uses the already-cached card thumbnail as the hero placeholder', () => {
    mockHooks(
      {},
      {
        cover_image_url: 'https://x/full.jpg',
        display_cover_url: 'https://x/full.jpg',
        cover_thumbnail_url: 'https://x/card.jpg',
      }
    );

    render(<TripDetailScreen navigation={mockNavigation} route={route} />);

    const hero = screen.getByTestId('trip-detail-cover-image');
    expect(hero.props.placeholder).toEqual([
      expect.objectContaining({ uri: 'https://x/card.jpg' }),
    ]);
  });

  it('does not remount the share callout footer when a page starts loading', () => {
    mockHooks({}, {}, { isFetchingNextPage: false });
    const { rerender } = render(<TripDetailScreen navigation={mockNavigation} route={route} />);
    expect(screen.getByText('share-callout')).toBeTruthy();
    expect(mockCalloutMounts).toHaveBeenCalledTimes(1);

    mockHooks({}, {}, { isFetchingNextPage: true });
    rerender(<TripDetailScreen navigation={mockNavigation} route={route} />);

    expect(mockCalloutMounts).toHaveBeenCalledTimes(1);
  });

  it('does not ask for the photo trip count it never shows', () => {
    mockHooks({});

    render(<TripDetailScreen navigation={mockNavigation} route={route} />);

    expect(useCountryPhotoInfoModule.useCountryPhotoInfo).toHaveBeenCalledWith('JP', {
      includeTripCount: false,
    });
  });

  it('keeps enough of the image grid rendered that fast flings do not blank', () => {
    mockHooks({});

    render(<TripDetailScreen navigation={mockNavigation} route={route} />);

    const grid = screen.getByTestId('trip-entries-grid');
    expect(grid.props.windowSize).toBeGreaterThanOrEqual(9);
    // iOS detaches clipped image views and re-attaches them blank on a fling.
    expect(grid.props.removeClippedSubviews).toBe(false);
  });
});
