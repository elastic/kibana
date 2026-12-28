/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Pixel floor of the first flyout in a service-map stack. A nested session re-clamps to this. */
export const SERVICE_MAP_FLYOUT_MIN_WIDTH = 660;

export type ServiceMapFlyoutSize = 'm' | 'fill';

/**
 * Width of a flyout opened from a service-map stack.
 * `start` is a new main (its own Back button) and matches the first flyout.
 * `fill` on that main covers the viewport. `inherit` stays `fill` beside a medium parent.
 */
export const flyoutSizeForSession = (session: 'inherit' | 'start'): ServiceMapFlyoutSize =>
  session === 'start' ? 'm' : 'fill';
