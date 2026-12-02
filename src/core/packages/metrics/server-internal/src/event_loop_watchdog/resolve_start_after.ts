/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { START_AFTER_BOUNDS_MS } from '../ops_config';

/**
 * The `startAfter` flags' value for "no value": the config value applies. It's also the flags'
 * fallback, so a missing flag, or one that isn't loaded yet, uses the config value too.
 */
export const START_AFTER_UNSET: number = -1;

export interface ResolvedStartAfter {
  ms: number;
  source: 'flag' | 'config';
  /** Set when the flag had a value that isn't valid, so the config value applies. */
  invalidFlagValue?: unknown;
}

/** Uses the flag value when it's a whole number of milliseconds within the `startAfter` bounds. */
export const resolveStartAfter = (flagValue: unknown, configMs: number): ResolvedStartAfter => {
  if (flagValue === START_AFTER_UNSET) {
    return { ms: configMs, source: 'config' };
  }
  const { min, max } = START_AFTER_BOUNDS_MS;
  if (
    typeof flagValue === 'number' &&
    Number.isInteger(flagValue) &&
    flagValue >= min &&
    flagValue <= max
  ) {
    return { ms: flagValue, source: 'flag' };
  }
  // Overrides reach the watchdog unchecked: a `"10s"` override arrives as a string.
  return { ms: configMs, source: 'config', invalidFlagValue: flagValue };
};
