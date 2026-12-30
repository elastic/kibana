/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { Logger } from '@kbn/core/server';
import type {
  InternalRoundingState,
  RoundingState,
  SLOGlobalSettingsRepository,
} from '../global_settings/slo_global_settings_repository';
import type { SliVolume } from './measure_sli_volume';
import { chooseDefaultRounding } from './measure_sli_volume';
import type { RoundingSchedule } from './rounding_schedule';
import {
  convergeRoundingSchedule,
  createRoundingSchedule,
  toDatedSliIndexRounding,
} from './rounding_schedule';

const MAX_WRITE_ATTEMPTS = 3;

interface Params {
  repository: Pick<SLOGlobalSettingsRepository, 'getRoundingState' | 'saveInternal'>;
  logger: Logger;
  measure: () => Promise<SliVolume>;
  now: Date;
}

type NextInternalState = InternalRoundingState & { roundingSchedule: RoundingSchedule };

/** The installer state a schedule write replaced, and the saved object version that write produced. */
export interface RoundingScheduleWrite {
  previous: InternalRoundingState;
  version: string | undefined;
}

export interface EnsuredRoundingSchedule {
  schedule: RoundingSchedule;
  // Set when the schedule was written, so the caller can restore the previous one.
  write?: RoundingScheduleWrite;
}

// Returns the internal state to write, or undefined when the stored schedule is up to date.
const computeInternalState = async (
  { requested, internal }: RoundingState,
  measure: () => Promise<SliVolume>,
  now: Date,
  logger: Logger
): Promise<NextInternalState | undefined> => {
  const { defaultRounding, roundingSchedule } = internal;
  if (roundingSchedule !== undefined) {
    const target = toDatedSliIndexRounding(requested, defaultRounding ?? 'M');
    const converged = convergeRoundingSchedule(roundingSchedule, target, now);
    if (converged === roundingSchedule) {
      if (roundingSchedule[roundingSchedule.length - 1].rounding !== target) {
        logger.warn(
          `Cannot apply the SLI index rounding [${target}]: the rounding schedule is full`
        );
      }
      return undefined;
    }
    return { ...internal, roundingSchedule: converged };
  }

  const { hasDatedIndices, docsPerDay } = await measure();
  const measured = docsPerDay === undefined ? 'M' : chooseDefaultRounding(docsPerDay);
  const chosen = toDatedSliIndexRounding(requested, measured);
  return {
    defaultRounding: measured,
    roundingSchedule: createRoundingSchedule({ chosen, hasDatedIndices, now }),
  };
};

/** Creates the SLI index rounding schedule, or converges it toward the requested rounding, and returns it. */
export const ensureRoundingSchedule = async ({
  repository,
  logger,
  measure,
  now,
}: Params): Promise<EnsuredRoundingSchedule> => {
  let volume: Promise<SliVolume> | undefined;
  const measureOnce = () => (volume ??= measure());

  for (let attempt = 1; ; attempt++) {
    const state = await repository.getRoundingState();
    const next = await computeInternalState(state, measureOnce, now, logger);
    if (next === undefined) {
      return { schedule: state.internal.roundingSchedule ?? [] };
    }

    try {
      const version = await repository.saveInternal(next, state.version);
      logger.info(`SLI index rounding schedule set to ${JSON.stringify(next.roundingSchedule)}`);
      return { schedule: next.roundingSchedule, write: { previous: state.internal, version } };
    } catch (err) {
      if (!SavedObjectsErrorHelpers.isConflictError(err) || attempt >= MAX_WRITE_ATTEMPTS) {
        throw err;
      }
      logger.debug('The global SLO settings changed while updating the rounding schedule');
    }
  }
};
