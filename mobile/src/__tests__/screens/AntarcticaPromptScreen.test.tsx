import { fireEvent, render, screen } from '../utils/testUtils';
import { createMockNavigation } from '../utils/mockFactories';

import { AntarcticaPromptScreen } from '@screens/onboarding/AntarcticaPromptScreen';
import { useOnboardingStore } from '@stores/onboardingStore';

import type { OnboardingStackScreenProps } from '@navigation/types';

const EXPO_IMAGE_HOST = 'ViewManagerAdapter_ExpoImage';

// Mock navigation
const mockNavigation =
  createMockNavigation() as unknown as OnboardingStackScreenProps<'AntarcticaPrompt'>['navigation'];
const mockRoute = {
  key: 'test',
  name: 'AntarcticaPrompt',
} as OnboardingStackScreenProps<'AntarcticaPrompt'>['route'];

describe('AntarcticaPromptScreen', () => {
  let addVisitedContinentSpy: jest.Mock;
  let toggleCountrySpy: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();

    // Set up spies for store actions
    addVisitedContinentSpy = jest.fn();
    toggleCountrySpy = jest.fn();

    useOnboardingStore.setState({
      visitedContinents: [],
      addVisitedContinent: addVisitedContinentSpy,
      toggleCountry: toggleCountrySpy,
    });
  });

  describe('Yes button', () => {
    it('calls addVisitedContinent with Antarctica', () => {
      render(<AntarcticaPromptScreen navigation={mockNavigation} route={mockRoute} />);

      fireEvent.press(screen.getByText('Yes'));

      expect(addVisitedContinentSpy).toHaveBeenCalledWith('Antarctica');
    });

    it('calls toggleCountry with AQ country code', () => {
      render(<AntarcticaPromptScreen navigation={mockNavigation} route={mockRoute} />);

      fireEvent.press(screen.getByText('Yes'));

      expect(toggleCountrySpy).toHaveBeenCalledWith('AQ');
    });

    it('navigates to ProgressSummary', () => {
      render(<AntarcticaPromptScreen navigation={mockNavigation} route={mockRoute} />);

      fireEvent.press(screen.getByText('Yes'));

      expect(mockNavigation.navigate).toHaveBeenCalledWith('ProgressSummary');
    });
  });

  describe('No button', () => {
    it('navigates to ProgressSummary without modifying store', () => {
      render(<AntarcticaPromptScreen navigation={mockNavigation} route={mockRoute} />);

      fireEvent.press(screen.getByText('No'));

      expect(addVisitedContinentSpy).not.toHaveBeenCalled();
      expect(toggleCountrySpy).not.toHaveBeenCalled();
      expect(mockNavigation.navigate).toHaveBeenCalledWith('ProgressSummary');
    });
  });

  describe('image decode hygiene', () => {
    it('renders the Antarctica illustration as an expo-image with contentFit contain', () => {
      render(<AntarcticaPromptScreen navigation={mockNavigation} route={mockRoute} />);

      const image = screen.getByTestId('antarctica-image');
      expect(image.type).toBe(EXPO_IMAGE_HOST);
      expect(image.props.contentFit).toBe('contain');
      // Fills its measurable animated container.
      expect(image.props.style).toEqual(expect.objectContaining({ width: '100%', height: '100%' }));
    });

    it('ships the illustration as a compact WebP, not the 1.18MB PNG', () => {
      // Source scan: the decode cost on mount scales with the file the screen
      // requires, which jest's asset transform hides.
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- node built-ins in a source-scan test
      const fs = require('fs') as typeof import('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- node built-ins in a source-scan test
      const path = require('path') as typeof import('path');
      const screenFile = path.join(
        __dirname,
        '../../screens/onboarding/AntarcticaPromptScreen.tsx'
      );
      const match = fs
        .readFileSync(screenFile, 'utf8')
        .match(/require\('([^']*continents\/Antarctica[^']*)'\)/);
      expect(match).not.toBeNull();
      const assetPath = path.resolve(path.dirname(screenFile), match![1]);
      expect(path.extname(assetPath)).toBe('.webp');
      expect(fs.statSync(assetPath).size).toBeLessThan(150 * 1024);
    });
  });
});
