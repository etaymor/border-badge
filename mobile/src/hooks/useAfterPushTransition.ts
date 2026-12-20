/**
 * useAfterPushTransition - run a callback once, after the screen's push has
 * (visually) settled.
 *
 * Why not `navigation.addListener('transitionEnd')`: the onboarding stack is
 * react-native-screen-transitions' blank-stack, and 3.2.1 emits no transition
 * events there (`BlankStackNavigationEventMap` is `{}`; only its native-stack
 * emits transitionStart/End). Nor `InteractionManager`: the library animates
 * on the UI thread and never registers an interaction handle.
 *
 * Why a progress threshold rather than the library's `animating` flag: the
 * onboarding spring (TRANSITION_SPEC_DEFAULT: stiffness 1000, damping 500,
 * mass 1.5) is heavily overdamped, so its tail decays like e^(-2t) and
 * Reanimated's energy cutoff (6e-9) keeps `animating` at 1 for ~4.7s. By
 * progress 0.9 (~1.1s) the screen is within a few dozen points of rest.
 *
 * A timer ceiling guarantees the callback still runs if progress never reports
 * (e.g. a screen rendered outside the stack).
 */

import { useEffect, useRef } from 'react';
import { runOnJS, useAnimatedReaction } from 'react-native-reanimated';
import { useScreenAnimation } from 'react-native-screen-transitions';

import { useStableCallback } from './useStableCallback';

/** Push progress (0 -> 1) at which the screen counts as arrived. */
export const PUSH_SETTLED_PROGRESS = 0.9;
/** Upper bound on the wait, whatever progress reports. */
export const PUSH_SETTLED_MAX_WAIT_MS = 1200;

export function useAfterPushTransition(callback: () => void): void {
  const firedRef = useRef(false);
  const fire = useStableCallback(() => {
    if (firedRef.current) return;
    firedRef.current = true;
    callback();
  });

  const animation = useScreenAnimation();

  useAnimatedReaction(
    () => animation.value.current.progress >= PUSH_SETTLED_PROGRESS,
    (settled, wasSettled) => {
      if (settled && !wasSettled) runOnJS(fire)();
    }
  );

  useEffect(() => {
    const id = setTimeout(fire, PUSH_SETTLED_MAX_WAIT_MS);
    return () => clearTimeout(id);
  }, [fire]);
}
