/**
 * usePassportAnimations: rows that already played their entrance must not be
 * left half-faded when they grow (positional row keys mean the trailing row
 * goes 1 -> 2 cards in place when a country is added).
 */

import { act, renderHook } from '@testing-library/react-native';
import { Animated, type ViewToken } from 'react-native';

import { usePassportAnimations } from '@hooks/usePassportAnimations';
import type { ListItem } from '../../screens/passport/passportTypes';

jest.mock('@hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));

function currentValue(v: Animated.Value): number {
  return (v as unknown as { __getValue: () => number }).__getValue();
}

describe('usePassportAnimations', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns the same animation values for an existing row key (no replay)', () => {
    const { result } = renderHook(() => usePassportAnimations(false));
    const first = result.current.getRowAnimationValues('stamp-row-0', 2);
    act(() => {
      jest.runAllTimers();
    });
    const again = result.current.getRowAnimationValues('stamp-row-0', 2);
    expect(again).toBe(first);
  });

  it('shows a card added to an already-animated row fully, instead of stuck at 0.4', () => {
    const { result } = renderHook(() => usePassportAnimations(false));
    const rowKey = 'stamp-row-0';
    const item: ListItem = { type: 'stamp-row', data: [], key: rowKey };

    result.current.getRowAnimationValues(rowKey, 1);
    act(() => {
      result.current.handleViewableItemsChanged({
        viewableItems: [{ item, key: rowKey, index: 0, isViewable: true } as ViewToken<ListItem>],
      });
      jest.runAllTimers();
    });

    // Row grows in place (a country was added to the trailing row)
    const resized = result.current.getRowAnimationValues(rowKey, 2);
    act(() => {
      jest.runAllTimers();
    });
    expect(currentValue(resized[1])).toBe(1);
  });

  it('shows a card added to a row animated via viewability (past the bootstrap rows)', () => {
    const { result } = renderHook(() => usePassportAnimations(false));
    // Exhaust the 6 bootstrapped rows so the next row is animated by viewability only
    for (let i = 0; i < 6; i++) result.current.getRowAnimationValues(`boot-${i}`, 2);

    const rowKey = 'stamp-row-6';
    const item: ListItem = { type: 'stamp-row', data: [], key: rowKey };
    result.current.getRowAnimationValues(rowKey, 1);
    act(() => {
      result.current.handleViewableItemsChanged({
        viewableItems: [{ item, key: rowKey, index: 0, isViewable: true } as ViewToken<ListItem>],
      });
      jest.runAllTimers();
    });

    const resized = result.current.getRowAnimationValues(rowKey, 2);
    act(() => {
      jest.runAllTimers();
    });
    expect(currentValue(resized[1])).toBe(1);
  });

  describe('render purity', () => {
    // getRowAnimationValues runs inside FlatList's renderItem. Starting
    // animations there (stopAnimation/setValue/setTimeout) is a side effect
    // during render: it re-fires on discarded/replayed renders.
    it('does not start or reset any animation while being called from render', () => {
      const timing = jest.spyOn(Animated, 'timing');
      const timeoutSpy = jest.spyOn(global, 'setTimeout');
      const { result } = renderHook(() => usePassportAnimations(false));
      timeoutSpy.mockClear();

      const values = result.current.getRowAnimationValues('stamps-row-0', 2);

      expect(timing).not.toHaveBeenCalled();
      expect(timeoutSpy).not.toHaveBeenCalled();
      expect(values.map(currentValue)).toEqual([0.4, 0.4]);
      timing.mockRestore();
      timeoutSpy.mockRestore();
    });

    // Native-driven timings never advance the JS value under Jest, so these
    // assert on the animations that were started rather than final values.
    it('starts the initial rows after commit, not during render', () => {
      const timing = jest.spyOn(Animated, 'timing');
      const parallel = jest.spyOn(Animated, 'parallel');
      const { result, rerender } = renderHook(() => usePassportAnimations(false));
      const values = result.current.getRowAnimationValues('stamps-row-0', 2);
      expect(parallel).not.toHaveBeenCalled();

      // The commit that rendered the row flushes the bootstrap
      rerender({});

      expect(parallel).toHaveBeenCalledTimes(1);
      expect(timing.mock.calls.map(([value]) => value)).toEqual(values);
      expect(timing.mock.calls.map(([, config]) => config.toValue)).toEqual([1, 1]);

      // ...exactly once: later commits do not replay it
      rerender({});
      expect(parallel).toHaveBeenCalledTimes(1);
      timing.mockRestore();
      parallel.mockRestore();
    });

    it('runs a viewability batch as one staggered composite, not a timer per card', () => {
      const parallel = jest.spyOn(Animated, 'parallel');
      const timing = jest.spyOn(Animated, 'timing');
      const { result } = renderHook(() => usePassportAnimations(false));
      // Use rows past the bootstrap budget so only viewability animates them
      for (let i = 0; i < 6; i++) result.current.getRowAnimationValues(`boot-${i}`, 2);
      const rows = ['unvisited-row-7', 'unvisited-row-8'];
      const values = rows.map((key) => result.current.getRowAnimationValues(key, 2));
      parallel.mockClear();
      timing.mockClear();

      act(() => {
        result.current.handleViewableItemsChanged({
          viewableItems: rows.map(
            (key, index) =>
              ({
                item: { type: 'unvisited-row', data: [], key } as ListItem,
                key,
                index,
                isViewable: true,
              }) as ViewToken<ListItem>
          ),
        });
      });

      expect(parallel).toHaveBeenCalledTimes(1);
      expect(timing.mock.calls.map(([value]) => value)).toEqual(values.flat());
      // Same diagonal wave as before: row * 12ms + card * 25ms
      expect(timing.mock.calls.map(([, config]) => config.delay)).toEqual([0, 25, 12, 37]);
      parallel.mockRestore();
      timing.mockRestore();
    });
  });
});
