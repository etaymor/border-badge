import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';

import { ReviewRequestModal } from '@components/review';

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
}));

describe('ReviewRequestModal', () => {
  const onRate = jest.fn();
  const onDismiss = jest.fn();

  const renderModal = (visible = true) =>
    render(<ReviewRequestModal visible={visible} onRate={onRate} onDismiss={onDismiss} />);

  beforeEach(() => jest.clearAllMocks());

  it('shows the signed note when visible', () => {
    const { getByText, getByLabelText } = renderModal();

    expect(getByText('A quick favor?')).toBeTruthy();
    expect(getByText(/I built Atlasi/)).toBeTruthy();
    expect(getByText(/a quick rating on the App Store/)).toBeTruthy();
    expect(getByText('Emerson')).toBeTruthy();
    expect(getByLabelText('Emerson')).toBeTruthy();
  });

  it('renders nothing when not visible', () => {
    expect(renderModal(false).queryByText('A quick favor?')).toBeNull();
  });

  it('calls only onRate from the rate button', () => {
    fireEvent.press(renderModal().getByLabelText('Rate Atlasi'));

    expect(onRate).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('still calls onRate when haptics are unavailable', () => {
    (Haptics.impactAsync as jest.Mock).mockRejectedValueOnce(new Error('unavailable'));

    fireEvent.press(renderModal().getByLabelText('Rate Atlasi'));

    expect(onRate).toHaveBeenCalledTimes(1);
  });

  it('calls only onDismiss from Maybe Later', () => {
    fireEvent.press(renderModal().getByLabelText('Maybe Later'));

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onRate).not.toHaveBeenCalled();
  });
});
