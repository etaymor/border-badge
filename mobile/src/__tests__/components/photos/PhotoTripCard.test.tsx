/**
 * PhotoTripCard renders inside FlashList v2 (PhotoTripsScreen, PhotoImportScreen),
 * which RECYCLES cell component instances: keyExtractor is not the React key,
 * so a scrolled-away card's instance is re-rendered with another trip's props.
 *
 * - Per-trip UI state (expanded selector, pending trip) must reset when the
 *   instance is handed a different trip.
 * - Expanding must not use LayoutAnimation on the cell height; FlashList has
 *   to re-measure the cell itself.
 * - The staggered entrance (index * 50ms from opacity 0) is only for the first
 *   screenful; cells mounted later while scrolling must not start invisible.
 */

import React from 'react';
import { LayoutAnimation } from 'react-native';
import { withDelay } from 'react-native-reanimated';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { PhotoTripCard } from '@screens/photos/components/PhotoTripCard';
import * as useCountriesModule from '@hooks/useCountries';
import type { TripCandidateDisplay } from '@services/photoImport';

jest.mock('@components/share/InlineTripSelector', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    InlineTripSelector: ({ selectedTripId }: { selectedTripId: string | null }) => (
      <Text testID="inline-trip-selector">{selectedTripId ?? 'none'}</Text>
    ),
  };
});

jest.mock('@screens/photos/components/PhotoThumbnail', () => ({
  PhotoThumbnail: () => null,
}));

function candidate(id: string, countryCode: string): TripCandidateDisplay {
  return {
    id,
    countryCode,
    dateRange: { start: new Date('2024-01-01'), end: new Date('2024-01-05') },
    photoIds: [],
    photoCount: 3,
    previewUris: [],
    previewAssetIds: [],
    locationClusterIds: [],
  };
}

const noop = {
  onSelectTrip: jest.fn(() => Promise.resolve()),
  onCreateTrip: jest.fn(() => Promise.resolve('new-trip')),
};

describe('PhotoTripCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(useCountriesModule, 'useCountryByCode').mockReturnValue({
      data: null,
      isLoading: false,
    } as unknown as ReturnType<typeof useCountriesModule.useCountryByCode>);
  });

  it('resets the expanded selector when a recycled cell gets another trip', () => {
    const { rerender } = render(
      <PhotoTripCard candidate={candidate('trip-a', 'JP')} index={0} {...noop} />
    );
    fireEvent.press(screen.getByText('JP'));
    expect(screen.getByTestId('inline-trip-selector')).toBeTruthy();

    // FlashList recycles this instance for a different trip
    rerender(<PhotoTripCard candidate={candidate('trip-b', 'FR')} index={0} {...noop} />);

    expect(screen.queryByTestId('inline-trip-selector')).toBeNull();
  });

  it('expands without a LayoutAnimation on the cell', () => {
    const configureNext = jest.spyOn(LayoutAnimation, 'configureNext');
    render(<PhotoTripCard candidate={candidate('trip-a', 'JP')} index={0} {...noop} />);

    fireEvent.press(screen.getByText('JP'));

    expect(screen.getByTestId('inline-trip-selector')).toBeTruthy();
    expect(configureNext).not.toHaveBeenCalled();
  });

  it('staggers the entrance for the first cards', () => {
    render(<PhotoTripCard candidate={candidate('trip-a', 'JP')} index={2} {...noop} />);

    expect(withDelay).toHaveBeenCalledWith(100, expect.anything());
  });

  it('does not delay (or hide) cards mounted deep in the list', () => {
    render(<PhotoTripCard candidate={candidate('trip-z', 'JP')} index={40} {...noop} />);

    expect(withDelay).not.toHaveBeenCalled();
  });
});
