/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { YDomainRange } from '@elastic/charts';

/** The room above the highest rate, as a share of it, so the peak doesn't touch the top. */
const HEADROOM = 0.1;
/** The top of the axis when nothing crashed: a fitted `[0, 0]` domain would center the line. */
const NO_CRASH_MAX = 0.01;

/** The y-axis of a crash rate chart: from 0, up to the highest rate with some headroom. */
export const crashRateYDomain = (rates: ReadonlyArray<number | null>): YDomainRange => {
  const max = rates.reduce<number>((highest, rate) => Math.max(highest, rate ?? 0), 0);
  return { min: 0, max: max > 0 ? max * (1 + HEADROOM) : NO_CRASH_MAX };
};
