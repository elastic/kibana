/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FallbackReason } from '../../../../common/detection_triage';
import type { NightshiftDetectionConfig } from '../../../config';

type TriagerSettingsValues = Omit<NightshiftDetectionConfig['triager'], 'spaceModes'>;

export interface TriagerSettings {
  get(spaceId: string): TriagerSettingsValues;
}

export const createTriagerSettings = ({
  spaceModes,
  ...values
}: NightshiftDetectionConfig['triager']): TriagerSettings => ({
  get: (spaceId) =>
    Object.hasOwn(spaceModes, spaceId) ? { ...values, mode: spaceModes[spaceId] } : values,
});

/**
 * The calls a run may still make. The runner checks it before each call and consumes one when the
 * call starts, so a call that fails or times out still counts.
 */
export interface TriagerBudget {
  /** `budget` when the run or the day has no call left; undefined otherwise. */
  check(): FallbackReason | undefined;
  tryConsume(): boolean;
  /** Calls left: the smaller of the run's and the day's limits, minus the calls made. */
  remaining(): number;
  /** Calls made through this budget, for the run summary. */
  readonly callsMade: number;
}

export interface CreateTriagerBudgetParams {
  settings: Pick<TriagerSettingsValues, 'maxCallsPerRun' | 'maxCallsPerDay'>;
  /** The day's calls in this space, read once when the run starts. */
  callsToday: number;
}

export const createTriagerBudget = ({
  settings,
  callsToday,
}: CreateTriagerBudgetParams): TriagerBudget => {
  // A fractional limit counts whole calls, as `getCapacity` plans them.
  const maxCallsPerRun = Math.floor(settings.maxCallsPerRun);
  const maxCallsPerDay = Math.floor(settings.maxCallsPerDay);
  let callsMade = 0;
  const remaining = (): number =>
    Math.max(0, Math.min(maxCallsPerRun - callsMade, maxCallsPerDay - callsToday - callsMade));

  return {
    check: () => (remaining() > 0 ? undefined : 'budget'),
    tryConsume: () => {
      if (remaining() === 0) {
        return false;
      }
      callsMade += 1;
      return true;
    },
    remaining,
    get callsMade() {
      return callsMade;
    },
  };
};
