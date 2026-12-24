/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Clock } from './state_action_machine';

/** `sleep` advances the clock by the requested duration; `advance` lets a fake action take time. */
export interface VirtualClock extends Clock {
  readonly advance: (duration: number) => void;
}

export const virtualClock = (start = 0): VirtualClock => {
  let time = start;
  return {
    now: () => time,
    sleep: async (duration) => {
      time += duration;
    },
    advance: (duration) => {
      time += duration;
    },
  };
};
