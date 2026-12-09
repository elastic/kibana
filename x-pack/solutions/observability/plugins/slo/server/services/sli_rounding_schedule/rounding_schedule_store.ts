/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { Logger } from '@kbn/core/server';
import { SLI_INDEX_ROUNDINGS } from '@kbn/slo-schema';
import { z, lazySchema } from '@kbn/zod';
import type { SliIndexRounding } from '../../domain/models';
import { SLO_GLOBAL_SETTINGS_ID, SO_SLO_GLOBAL_SETTINGS_TYPE } from '../../saved_objects';
import type { SliVolume } from './measure_sli_volume';
import { chooseAutomaticRounding } from './measure_sli_volume';
import type { RoundingSchedule } from './rounding_schedule';
import {
  convergeRoundingSchedule,
  createRoundingSchedule,
  isValidRoundingSchedule,
  toDatedSliIndexRounding,
} from './rounding_schedule';

const MAX_WRITE_ATTEMPTS = 3;

const datedSliIndexRoundingSchema = lazySchema(() => z.enum(['M', 'w', 'd']));

export const roundingScheduleSchema = lazySchema(() =>
  z.array(
    z.object({
      from: z.string().nullable(),
      rounding: z.enum(['legacy', 'M', 'w', 'd']),
    })
  )
);

const internalStateSchema = lazySchema(() =>
  z.object({
    automaticRounding: datedSliIndexRoundingSchema.optional(),
    roundingSchedule: roundingScheduleSchema.optional(),
  })
);

const storedStateSchema = lazySchema(() =>
  z.object({
    sliIndexRounding: z
      .object({ rounding: z.enum(SLI_INDEX_ROUNDINGS) })
      .nullable()
      .optional(),
    internal: internalStateSchema.optional(),
  })
);

type InternalState = z.output<typeof internalStateSchema>;
type StoredState = z.input<typeof storedStateSchema>;

export interface RoundingScheduleState {
  // undefined when no rounding is saved: the automatic rounding applies.
  requested: SliIndexRounding['rounding'] | undefined;
  internal: InternalState;
  // The saved object version, undefined when the saved object does not exist.
  version: string | undefined;
}

interface EnsureParams {
  measure: () => Promise<SliVolume>;
  now: Date;
}

/** Reads and writes the SLI index rounding schedule; the resource installer is its only writer. */
export class RoundingScheduleStore {
  constructor(
    private readonly soClient: SavedObjectsClientContract,
    private readonly logger: Logger
  ) {}

  public async read(): Promise<RoundingScheduleState> {
    let attributes: StoredState;
    let version: string | undefined;
    try {
      ({ attributes, version } = await this.soClient.get<StoredState>(
        SO_SLO_GLOBAL_SETTINGS_TYPE,
        SLO_GLOBAL_SETTINGS_ID
      ));
    } catch (err) {
      if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
        return { requested: undefined, internal: {}, version: undefined };
      }
      throw err;
    }

    // A schedule rebuilt from the clock could move a segment already in effect: never recreate it.
    const result = storedStateSchema.safeParse(attributes);
    const schedule = result.success ? result.data.internal?.roundingSchedule : undefined;
    if (!result.success || (schedule !== undefined && !isValidRoundingSchedule(schedule))) {
      throw new Error('Invalid stored SLI index rounding schedule');
    }

    const { sliIndexRounding, internal = {} } = result.data;
    return { requested: sliIndexRounding?.rounding, internal, version };
  }

  /** Creates the schedule, or converges it toward the requested rounding, and returns it. */
  public async ensureSchedule({ measure, now }: EnsureParams): Promise<RoundingSchedule> {
    let volume: Promise<SliVolume> | undefined;
    const measureOnce = () => (volume ??= measure());

    for (let attempt = 1; ; attempt++) {
      const state = await this.read();
      const next = await this.computeInternalState(state, measureOnce, now);
      if (next === undefined) {
        return state.internal.roundingSchedule ?? [];
      }

      try {
        await this.write(next, state.version);
        this.logger.info(
          `SLI index rounding schedule set to ${JSON.stringify(next.roundingSchedule)}`
        );
        return next.roundingSchedule;
      } catch (err) {
        if (!SavedObjectsErrorHelpers.isConflictError(err) || attempt >= MAX_WRITE_ATTEMPTS) {
          throw err;
        }
        this.logger.debug('The global SLO settings changed while updating the rounding schedule');
      }
    }
  }

  // Returns the internal state to write, or undefined when the stored schedule is up to date.
  private async computeInternalState(
    { requested, internal }: RoundingScheduleState,
    measure: () => Promise<SliVolume>,
    now: Date
  ): Promise<(InternalState & { roundingSchedule: RoundingSchedule }) | undefined> {
    const { automaticRounding, roundingSchedule } = internal;
    if (roundingSchedule !== undefined) {
      const target = toDatedSliIndexRounding(requested, automaticRounding ?? 'M');
      const converged = convergeRoundingSchedule(roundingSchedule, target, now);
      if (converged === roundingSchedule) {
        if (roundingSchedule[roundingSchedule.length - 1].rounding !== target) {
          this.logger.warn(
            `Cannot apply the SLI index rounding [${target}]: the rounding schedule is full`
          );
        }
        return undefined;
      }
      return { ...internal, roundingSchedule: [...converged] };
    }

    const { hasDatedIndices, docsPerDay } = await measure();
    const automatic = docsPerDay === undefined ? 'M' : chooseAutomaticRounding(docsPerDay);
    const chosen = toDatedSliIndexRounding(requested, automatic);
    return {
      automaticRounding: automatic,
      roundingSchedule: [...createRoundingSchedule({ chosen, hasDatedIndices, now })],
    };
  }

  private async write(internal: InternalState, version: string | undefined): Promise<void> {
    if (version === undefined) {
      await this.soClient.create<StoredState>(
        SO_SLO_GLOBAL_SETTINGS_TYPE,
        { internal },
        { id: SLO_GLOBAL_SETTINGS_ID, overwrite: false }
      );
      return;
    }
    await this.soClient.update<StoredState>(
      SO_SLO_GLOBAL_SETTINGS_TYPE,
      SLO_GLOBAL_SETTINGS_ID,
      { internal },
      { version }
    );
  }
}
