/**
 * Entrance hooks must not re-render their host screen when the entrance ends.
 *
 * useScreenEntrance drives every onboarding screen. It used to hold an
 * `isComplete` state that flipped ~550ms after mount, forcing a full re-render
 * of the screen (mid-transition on fast pushes) that nobody consumed.
 * useStaggeredEntrance added two more (`isFirstComplete`, `isComplete`); the
 * only consumer needs a one-shot "first card landed" signal, which is now a
 * callback (`onFirstComplete`) instead of state.
 */

import { act, renderHook } from '@testing-library/react-native';
import { Animated } from 'react-native';

import { useScreenEntrance } from '@hooks/useScreenEntrance';
import { useStaggeredEntrance } from '@hooks/useStaggeredEntrance';

jest.mock('@hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));

function finishImmediately() {
  return {
    start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }),
    stop: jest.fn(),
    reset: jest.fn(),
  } as unknown as Animated.CompositeAnimation;
}

describe('entrance hooks render count', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('useScreenEntrance does not re-render when the entrance completes', () => {
    jest.spyOn(Animated, 'stagger').mockImplementation(() => finishImmediately());
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useScreenEntrance({ elementCount: 4 });
    });
    act(() => {
      jest.runAllTimers();
    });
    expect(renders).toBe(1);
  });

  it('useStaggeredEntrance does not re-render while its stagger runs', () => {
    jest.spyOn(Animated, 'spring').mockImplementation(() => finishImmediately());
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useStaggeredEntrance({ itemCount: 4, staggerDelay: 40 });
    });
    act(() => {
      jest.runAllTimers();
    });
    expect(renders).toBe(1);
  });

  it('useStaggeredEntrance reports the first item landing through onFirstComplete, once', () => {
    jest.spyOn(Animated, 'spring').mockImplementation(() => finishImmediately());
    const onFirstComplete = jest.fn();
    renderHook(() =>
      useStaggeredEntrance({ itemCount: 4, staggerDelay: 40, autoStart: true, onFirstComplete })
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(onFirstComplete).toHaveBeenCalledTimes(1);
  });
});
