/**
 * AnimatedCardWrapper must not build new interpolation nodes on every render.
 * Each interpolate() call allocates an AnimatedInterpolation that has to be
 * attached (and, with the native driver, serialized to native) again.
 */

import { Animated, Text } from 'react-native';
import { render } from '@testing-library/react-native';

import { AnimatedCardWrapper } from '@components/passport/AnimatedCardWrapper';

describe('AnimatedCardWrapper', () => {
  it('reuses its interpolations across re-renders with the same value', () => {
    const value = new Animated.Value(1);
    const interpolate = jest.spyOn(value, 'interpolate');

    const { rerender } = render(
      <AnimatedCardWrapper animValue={value}>
        <Text>a</Text>
      </AnimatedCardWrapper>
    );
    expect(interpolate).toHaveBeenCalledTimes(2);

    rerender(
      <AnimatedCardWrapper animValue={value}>
        <Text>b</Text>
      </AnimatedCardWrapper>
    );
    expect(interpolate).toHaveBeenCalledTimes(2);
  });
});
