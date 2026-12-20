import { useCallback, useEffect, useRef } from 'react';
import { Animated, Easing, type ViewToken } from 'react-native';
import type { ListItem } from '../screens/passport/passportTypes';
import { useReducedMotion } from './useReducedMotion';

// ============ ANIMATION CONSTANTS ============

// Maximum cached animation values before cleanup triggers
// ~100 rows covers most scrolling patterns without excessive memory
const MAX_CACHED_ANIMATION_VALUES = 100;
const INITIAL_BOOTSTRAP_ROWS = 6;
// Diagonal wave stagger timing (passport-specific tuning)
/** Delay between cards within a row (ms) */
export const CARD_STAGGER_DELAY = 25;
/** Additional delay between rows for diagonal wave effect (ms) */
export const ROW_STAGGER_DELAY = 12;
/** Maximum total duration for stagger sequence (ms) - passport specific */
export const STAGGER_MAX_DURATION_PASSPORT = 280;

type RowToAnimate = { rowKey: string; values: Animated.Value[] };

export function usePassportAnimations(_isLoading: boolean) {
  // Check for reduced motion preference (WCAG 2.1 Level AA)
  const reduceMotion = useReducedMotion();

  // Store animation values per row with LRU-style tracking
  const rowAnimationValuesRef = useRef<Map<string, Animated.Value[]>>(new Map());
  // Track access order for LRU cleanup (most recent at end)
  const accessOrderRef = useRef<string[]>([]);
  // Track rows that have already animated (avoid flicker on repeated callbacks)
  const animatedRowKeysRef = useRef<Set<string>>(new Set());
  // Ref to hold current reduce motion state for stable callbacks
  const reduceMotionRef = useRef(reduceMotion);
  // Track row indices for diagonal wave calculation
  const rowIndexMapRef = useRef<Map<string, number>>(new Map());
  // Counter for assigning row indices
  const nextRowIndexRef = useRef(0);
  // Bootstrap a few rows in case the viewability callback is delayed
  const bootstrappedRowCountRef = useRef(0);
  // Initial rows waiting for their entrance. Queued by getRowAnimationValues
  // (which runs inside renderItem) and started from an effect after the commit,
  // so nothing is started, stopped or scheduled during render.
  const pendingBootstrapRef = useRef<Map<string, Animated.Value[]>>(new Map());
  // Running entrance composites, so unmount / reduce-motion can stop them
  // (stopping a composite also cancels its children's pending delays)
  const runningAnimationsRef = useRef<Set<Animated.CompositeAnimation>>(new Set());

  // Fade animation for container (always visible)
  const fadeAnim = useRef(new Animated.Value(1)).current;

  // Viewability config (stable reference)
  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 10,
    minimumViewTime: 0,
  }).current;

  // Keep refs in sync with current values
  useEffect(() => {
    reduceMotionRef.current = reduceMotion;
  }, [reduceMotion]);

  /**
   * Play the entrance for a batch of rows as ONE composite: a diagonal wave
   * (top-left to bottom-right) where each card's start offset is carried by
   * Animated.timing's own `delay` rather than a hand-managed setTimeout per card.
   */
  const runEntrance = useCallback((rows: RowToAnimate[], duration: number) => {
    if (rows.length === 0) return;

    // Sort by row index for a consistent wave, relative to the first row
    const ordered = rows
      .map((row) => ({ ...row, rowIndex: rowIndexMapRef.current.get(row.rowKey) ?? 0 }))
      .sort((a, b) => a.rowIndex - b.rowIndex);
    const baseRowIndex = ordered[0].rowIndex;

    const animations: Animated.CompositeAnimation[] = [];
    for (const { rowIndex, values } of ordered) {
      const rowDelay = (rowIndex - baseRowIndex) * ROW_STAGGER_DELAY;
      values.forEach((value, cardIndex) => {
        // Diagonal wave: cards further right start later within their row
        const delay = Math.min(
          rowDelay + cardIndex * CARD_STAGGER_DELAY,
          STAGGER_MAX_DURATION_PASSPORT
        );
        animations.push(
          Animated.timing(value, {
            toValue: 1,
            duration,
            delay,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          })
        );
      });
    }

    const composite = Animated.parallel(animations);
    runningAnimationsRef.current.add(composite);
    composite.start(() => {
      runningAnimationsRef.current.delete(composite);
    });
  }, []);

  // Update access order for LRU tracking
  const updateAccessOrder = useCallback((rowKey: string) => {
    const order = accessOrderRef.current;
    const existingIndex = order.indexOf(rowKey);
    if (existingIndex !== -1) {
      order.splice(existingIndex, 1);
    }
    order.push(rowKey);
  }, []);

  // Clean up oldest entries when cache exceeds limit
  const cleanupIfNeeded = useCallback(() => {
    const cache = rowAnimationValuesRef.current;
    const order = accessOrderRef.current;

    if (cache.size <= MAX_CACHED_ANIMATION_VALUES) {
      return;
    }

    // Remove oldest entries (first half of excess)
    const excess = cache.size - MAX_CACHED_ANIMATION_VALUES;
    const toRemove = Math.max(1, Math.floor(excess / 2) + 10);

    for (let i = 0; i < toRemove && order.length > 0; i++) {
      const oldestKey = order.shift();
      if (oldestKey) {
        cache.delete(oldestKey);
      }
    }
  }, []);

  // Get or create animation values for a row. Called from renderItem, so it
  // only reads/creates cached values; it never starts an animation.
  // Values start at 0.4 and wait for the bootstrap effect or visibility callback.
  const getRowAnimationValues = useCallback(
    (rowKey: string, cardCount: number): Animated.Value[] => {
      // Update access order for LRU tracking
      updateAccessOrder(rowKey);

      // Always return existing values if we have them (resize if data changed)
      const existing = rowAnimationValuesRef.current.get(rowKey);
      if (existing) {
        if (existing.length !== cardCount) {
          // Row keys are positional, so a row grows/shrinks in place when a
          // country is added/removed. If this row already played its entrance,
          // nothing will animate the new card again — show it fully instead of
          // leaving it stuck at the 0.4 start value.
          const alreadyAnimated = animatedRowKeysRef.current.has(rowKey);
          const resizedValues = Array.from({ length: cardCount }, (_, index) => {
            if (existing[index]) return existing[index];
            // Not-yet-animated rows start mostly visible; the visibility
            // callback (which reads the updated array) will fade them in
            return new Animated.Value(reduceMotionRef.current || alreadyAnimated ? 1 : 0.4);
          });
          rowAnimationValuesRef.current.set(rowKey, resizedValues);
          cleanupIfNeeded();
          return resizedValues;
        }
        return existing;
      }

      // Assign row index for diagonal wave calculation
      if (!rowIndexMapRef.current.has(rowKey)) {
        rowIndexMapRef.current.set(rowKey, nextRowIndexRef.current++);
      }

      // Respect reduced motion preference
      if (reduceMotionRef.current) {
        const values = Array.from({ length: cardCount }, () => new Animated.Value(1));
        rowAnimationValuesRef.current.set(rowKey, values);
        cleanupIfNeeded();
        return values;
      }

      // New row - start mostly visible, will animate when visible
      const values = Array.from({ length: cardCount }, () => new Animated.Value(0.4));
      rowAnimationValuesRef.current.set(rowKey, values);
      cleanupIfNeeded();

      // Queue the initial viewport rows so they animate even if viewability is
      // late. Started after commit by the effect below, never here in render.
      if (bootstrappedRowCountRef.current < INITIAL_BOOTSTRAP_ROWS) {
        bootstrappedRowCountRef.current += 1;
        pendingBootstrapRef.current.set(rowKey, values);
      }

      return values;
    },
    [updateAccessOrder, cleanupIfNeeded]
  );

  // Start queued initial rows after each commit of the screen. FlatList renders
  // its initial cells synchronously inside the same commit, so the rows queued
  // by renderItem are flushed right after they mount. No-op once drained.
  useEffect(() => {
    const pending = pendingBootstrapRef.current;
    if (pending.size === 0) return;
    const rows: RowToAnimate[] = [];
    pending.forEach((queuedValues, rowKey) => {
      // The viewability callback may already have claimed it
      if (animatedRowKeysRef.current.has(rowKey)) return;
      animatedRowKeysRef.current.add(rowKey);
      // Prefer the cache: the row may have been resized since it was queued
      rows.push({ rowKey, values: rowAnimationValuesRef.current.get(rowKey) ?? queuedValues });
    });
    pending.clear();
    if (reduceMotionRef.current) return;
    runEntrance(rows, 240);
  });

  // Handle row visibility changes - animate rows when they become visible
  // Implements diagonal wave stagger pattern (top-left to bottom-right)
  // Must be a stable ref for FlatList
  const handleViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken<ListItem>[] }) => {
      // Skip all animations if reduce motion is enabled
      if (reduceMotionRef.current) {
        return;
      }

      // Collect all rows that need animation
      const rowsToAnimate: RowToAnimate[] = [];

      viewableItems.forEach((viewToken) => {
        const item = viewToken.item;
        if (!item || !viewToken.isViewable) return;
        if (item.type !== 'stamp-row' && item.type !== 'unvisited-row') return;

        const rowKey = item.key;

        // Avoid re-triggering rows that already animated
        if (animatedRowKeysRef.current.has(rowKey)) {
          return;
        }

        const values = rowAnimationValuesRef.current.get(rowKey);
        if (!values) {
          return;
        }

        // Mark as animated so later callbacks (and in-place row resizes) don't
        // treat it as a fresh row; it no longer needs the bootstrap either
        animatedRowKeysRef.current.add(rowKey);
        pendingBootstrapRef.current.delete(rowKey);
        rowsToAnimate.push({ rowKey, values });
      });

      runEntrance(rowsToAnimate, 260);
    }
  ).current;

  // Get item key for FlatList
  const getItemKey = useCallback((item: ListItem) => item.key, []);

  // Stop in-flight entrances (and their pending delays) on unmount
  useEffect(() => {
    const running = runningAnimationsRef.current;
    return () => {
      running.forEach((animation) => animation.stop());
      running.clear();
    };
  }, []);

  // Stop all animations when reduce motion is enabled
  useEffect(() => {
    if (reduceMotion) {
      // Stop running entrances, including their pending delays
      runningAnimationsRef.current.forEach((animation) => animation.stop());
      runningAnimationsRef.current.clear();
      pendingBootstrapRef.current.clear();
      animatedRowKeysRef.current.clear();

      // Set all animation values to 1 (fully visible)
      rowAnimationValuesRef.current.forEach((values) => {
        values.forEach((value) => {
          value.stopAnimation();
          value.setValue(1);
        });
      });
    }
  }, [reduceMotion]);

  return {
    fadeAnim,
    viewabilityConfig,
    getRowAnimationValues,
    handleViewableItemsChanged,
    getItemKey,
  };
}
