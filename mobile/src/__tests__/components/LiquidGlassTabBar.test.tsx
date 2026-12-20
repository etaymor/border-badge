import { fireEvent, render, screen } from '../utils/testUtils';

import LiquidGlassTabBar from '@components/navigation/LiquidGlassTabBar';

// Count BlurView mounts so the hide/show path can prove it never remounts the
// (expensive, native) blur layer.
let mockBlurMounts = 0;
jest.mock('expo-blur', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mockReact = require('react') as typeof import('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native') as typeof import('react-native');
  function BlurView({ children }: { children?: React.ReactNode }) {
    mockReact.useEffect(() => {
      mockBlurMounts += 1;
    }, []);
    return mockReact.createElement(View, { testID: 'tab-bar-blur' }, children);
  }
  return { BlurView };
});

// Mock expo-haptics
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));

describe('LiquidGlassTabBar', () => {
  const createMockProps = (activeIndex = 0) => {
    const mockNavigation = {
      emit: jest.fn(() => ({ defaultPrevented: false })),
      navigate: jest.fn(),
    };

    const mockState = {
      index: activeIndex,
      routes: [
        { key: 'passport-key', name: 'Passport', params: undefined },
        { key: 'dreams-key', name: 'Dreams', params: undefined },
        { key: 'trips-key', name: 'Trips', params: undefined },
        { key: 'friends-key', name: 'Friends', params: undefined },
      ],
    };

    const mockDescriptors = {
      'passport-key': { options: { title: 'Passport' } },
      'dreams-key': { options: { title: 'Dreams' } },
      'trips-key': { options: { title: 'Trips' } },
      'friends-key': { options: { title: 'Friends' } },
    };

    return {
      state: mockState,
      descriptors: mockDescriptors,
      navigation: mockNavigation,
    } as unknown as Parameters<typeof LiquidGlassTabBar>[0];
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders all tab items', () => {
    render(<LiquidGlassTabBar {...createMockProps()} />);

    expect(screen.getByTestId('tab-passport')).toBeTruthy();
    expect(screen.getByTestId('tab-dreams')).toBeTruthy();
    expect(screen.getByTestId('tab-trips')).toBeTruthy();
    expect(screen.getByTestId('tab-friends')).toBeTruthy();
  });

  it('marks the active tab as selected', () => {
    render(<LiquidGlassTabBar {...createMockProps(0)} />);

    const passportTab = screen.getByTestId('tab-passport');
    expect(passportTab.props.accessibilityState).toEqual({ selected: true });

    const dreamsTab = screen.getByTestId('tab-dreams');
    expect(dreamsTab.props.accessibilityState).toEqual({});
  });

  it('navigates to tab when pressed', () => {
    const props = createMockProps(0);
    render(<LiquidGlassTabBar {...props} />);

    fireEvent.press(screen.getByTestId('tab-dreams'));

    expect(props.navigation.emit).toHaveBeenCalledWith({
      type: 'tabPress',
      target: 'dreams-key',
      canPreventDefault: true,
    });
    expect(props.navigation.navigate).toHaveBeenCalledWith('Dreams', undefined);
  });

  it('does not navigate when pressing already active tab', () => {
    const props = createMockProps(0);
    render(<LiquidGlassTabBar {...props} />);

    fireEvent.press(screen.getByTestId('tab-passport'));

    expect(props.navigation.emit).toHaveBeenCalled();
    expect(props.navigation.navigate).not.toHaveBeenCalled();
  });

  it('emits tabLongPress event on long press', () => {
    const props = createMockProps(0);
    render(<LiquidGlassTabBar {...props} />);

    fireEvent(screen.getByTestId('tab-dreams'), 'longPress');

    expect(props.navigation.emit).toHaveBeenCalledWith({
      type: 'tabLongPress',
      target: 'dreams-key',
    });
  });

  it('has correct accessibility labels', () => {
    render(<LiquidGlassTabBar {...createMockProps()} />);

    expect(screen.getByTestId('tab-passport').props.accessibilityLabel).toBe('Passport tab');
    expect(screen.getByTestId('tab-dreams').props.accessibilityLabel).toBe('Dreams tab');
    expect(screen.getByTestId('tab-trips').props.accessibilityLabel).toBe('Trips tab');
    expect(screen.getByTestId('tab-friends').props.accessibilityLabel).toBe('Friends tab');
  });

  it('triggers haptic feedback on press', async () => {
    const Haptics = jest.requireMock('expo-haptics');
    const props = createMockProps(0);
    render(<LiquidGlassTabBar {...props} />);

    fireEvent.press(screen.getByTestId('tab-dreams'));

    expect(Haptics.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
  });

  describe('hiding on HIDDEN_TAB_BAR_SCREENS', () => {
    const withHidden = (hidden: boolean) => {
      const props = createMockProps(0);
      (props.descriptors as Record<string, { options: Record<string, unknown> }>)[
        'passport-key'
      ].options.tabBarStyle = hidden ? { display: 'none' } : undefined;
      return props;
    };

    beforeEach(() => {
      mockBlurMounts = 0;
    });

    it('keeps the bar mounted but non-interactive and hidden from accessibility', () => {
      render(<LiquidGlassTabBar {...withHidden(true)} />);

      // Hidden from accessibility, so opt in to finding hidden elements.
      const bar = screen.getByTestId('liquid-glass-tab-bar', { includeHiddenElements: true });
      expect(bar.props.pointerEvents).toBe('none');
      expect(bar.props.accessibilityElementsHidden).toBe(true);
      expect(bar.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(screen.getByTestId('tab-bar-blur', { includeHiddenElements: true })).toBeTruthy();
      // And invisible to queries that respect accessibility (VoiceOver parity).
      expect(screen.queryByTestId('tab-passport')).toBeNull();
    });

    it('is interactive when visible', () => {
      render(<LiquidGlassTabBar {...withHidden(false)} />);

      const bar = screen.getByTestId('liquid-glass-tab-bar');
      expect(bar.props.pointerEvents).toBe('box-none');
      expect(bar.props.accessibilityElementsHidden).toBe(false);
    });

    it('never remounts the blur layer when toggling hidden <-> visible', () => {
      const { rerender } = render(<LiquidGlassTabBar {...withHidden(false)} />);
      rerender(<LiquidGlassTabBar {...withHidden(true)} />);
      rerender(<LiquidGlassTabBar {...withHidden(false)} />);
      rerender(<LiquidGlassTabBar {...withHidden(true)} />);

      expect(mockBlurMounts).toBe(1);
    });
  });
});
