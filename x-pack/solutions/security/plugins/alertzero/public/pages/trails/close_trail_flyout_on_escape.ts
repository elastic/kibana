/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_FLYOUT_TEST_SUBJ } from './trail_flyout';

const isInsideTrailFlyout = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(`[data-test-subj="${TRAIL_FLYOUT_TEST_SUBJ}"]`) != null;

/**
 * Makes Escape pressed inside the trail flyout close the trail flyout alone, and returns how to stop.
 *
 * Every open `EuiFlyout` closes on any Escape: it listens to `keydown` on the window, in the bubble
 * phase, wherever the focus is. So with the trail over another flyout (the alert flyout, opened by
 * core's overlays), one Escape closes both. The trail flyout is portaled into `document.body`, outside
 * the root this plugin mounts, so a handler on that root never sees the event either.
 *
 * The listener is on `document.body` in the bubble phase: it runs after whatever inside the flyout
 * handles Escape itself (a popover, a combo box: those call `preventDefault`, and a handled event is
 * left alone) and before the window listeners, which it keeps from seeing the event. It stops the
 * event and calls `onEscape` itself, as the flyout's own window listener no longer gets to. Escape
 * pressed anywhere else is not touched.
 */
export const closeTrailFlyoutOnEscape = (onEscape: () => void): (() => void) => {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !isInsideTrailFlyout(event.target)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onEscape();
  };

  document.body.addEventListener('keydown', onKeyDown);
  return () => document.body.removeEventListener('keydown', onKeyDown);
};
