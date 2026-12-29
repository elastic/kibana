/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { Logger } from '@kbn/core/server';
import { SLI_INDEX_ROUNDINGS, sloGlobalSettingsSchema } from '@kbn/slo-schema';
import { lazySchema, z } from '@kbn/zod';
import type {
  SliIndexRounding,
  SLOGlobalSettings,
  SLOGlobalSettingsUpdate,
  StoredSLOGlobalSettings,
} from '../../domain/models';
import { SLO_GLOBAL_SETTINGS_ID, SO_SLO_GLOBAL_SETTINGS_TYPE } from '../../saved_objects';
import type { DatedSliIndexRounding } from '../../../common/constants';
import { DATED_SLI_INDEX_ROUNDINGS } from '../../../common/constants';
import type { RoundingSchedule } from '../sli_rounding_schedule/rounding_schedule';
import { isValidRoundingSchedule } from '../sli_rounding_schedule/rounding_schedule';

const defaultRoundingSchema = lazySchema(() => z.enum(DATED_SLI_INDEX_ROUNDINGS));

// A schedule rebuilt from the clock could move a segment already in effect: an invalid one is never replaced.
const roundingScheduleSchema = lazySchema(() =>
  z
    .array(
      z.object({
        from: z.string().nullable(),
        rounding: z.enum(['legacy', ...DATED_SLI_INDEX_ROUNDINGS]),
      })
    )
    .refine(isValidRoundingSchedule)
);

const roundingStateSchema = lazySchema(() =>
  z.object({
    sliIndexRounding: z.object({ rounding: z.enum(SLI_INDEX_ROUNDINGS) }).optional(),
    internal: z
      .object({
        defaultRounding: defaultRoundingSchema.optional(),
        roundingSchedule: roundingScheduleSchema.optional(),
      })
      .optional(),
  })
);

// The `internal` block is written by the resource installer only, apart from the settings blocks.
export interface InternalRoundingState {
  defaultRounding?: DatedSliIndexRounding;
  roundingSchedule?: RoundingSchedule;
}

type StoredAttributes = StoredSLOGlobalSettings & { internal?: InternalRoundingState };

interface StoredSavedObject {
  attributes: StoredAttributes;
  version?: string;
}

// The settings with what the resource installer wrote; each installer value is undefined until it is
// computed, or when it is invalid.
export interface SLOGlobalSettingsWithInternal {
  settings: SLOGlobalSettings;
  internal: InternalRoundingState;
}

export interface RoundingState {
  // undefined when no rounding is saved: the default rounding applies.
  requested: SliIndexRounding['rounding'] | undefined;
  internal: InternalRoundingState;
  // The saved object version, undefined when the saved object does not exist.
  version: string | undefined;
}

export interface SLOGlobalSettingsRepository {
  get(): Promise<SLOGlobalSettings>;
  getWithInternal(): Promise<SLOGlobalSettingsWithInternal>;
  getRoundingState(): Promise<RoundingState>;
  save(update: SLOGlobalSettingsUpdate): Promise<SLOGlobalSettings>;
  saveInternal(
    internal: InternalRoundingState,
    version: string | undefined
  ): Promise<string | undefined>;
}

export class DefaultSLOGlobalSettingsRepository implements SLOGlobalSettingsRepository {
  constructor(
    private soClient: SavedObjectsClientContract,
    private logger: Logger
  ) {}

  /** Returns the stored settings, or none when the saved object is missing or invalid. */
  async get(): Promise<SLOGlobalSettings> {
    return this.parseSettings(await this.findStored());
  }

  /** Returns the stored settings with the default rounding and the rounding schedule written by the resource installer. */
  async getWithInternal(): Promise<SLOGlobalSettingsWithInternal> {
    const stored = await this.findStored();
    return { settings: this.parseSettings(stored), internal: this.parseInternal(stored) };
  }

  /** Returns the requested rounding, the installer state and the saved object version; throws when they are invalid. */
  async getRoundingState(): Promise<RoundingState> {
    const stored = await this.findStored();
    if (!stored) {
      return { requested: undefined, internal: {}, version: undefined };
    }

    const result = roundingStateSchema.safeParse(stored.attributes);
    if (!result.success) {
      throw new Error('Invalid stored SLI index rounding schedule');
    }

    const { sliIndexRounding, internal = {} } = result.data;
    return { requested: sliIndexRounding?.rounding, internal, version: stored.version };
  }

  /** Writes the given setting blocks stamped with the current date, leaving the other stored blocks untouched. */
  async save({
    sliRetention,
    sliIndexRounding,
  }: SLOGlobalSettingsUpdate): Promise<SLOGlobalSettings> {
    const updatedAt = new Date();
    const settings: SLOGlobalSettings = {
      ...(sliRetention && { sliRetention: { ...sliRetention, updatedAt } }),
      ...(sliIndexRounding && { sliIndexRounding: { ...sliIndexRounding, updatedAt } }),
    };
    const toStore = sloGlobalSettingsSchema.encode(settings);

    await this.soClient.update<StoredSLOGlobalSettings>(
      SO_SLO_GLOBAL_SETTINGS_TYPE,
      SLO_GLOBAL_SETTINGS_ID,
      toStore,
      { upsert: toStore }
    );

    return settings;
  }

  /**
   * Writes the installer state, failing with a conflict when the saved object changed since `version` was
   * read, and returns the new saved object version.
   */
  async saveInternal(
    internal: InternalRoundingState,
    version: string | undefined
  ): Promise<string | undefined> {
    if (version === undefined) {
      const created = await this.soClient.create<StoredAttributes>(
        SO_SLO_GLOBAL_SETTINGS_TYPE,
        { internal },
        { id: SLO_GLOBAL_SETTINGS_ID, overwrite: false }
      );
      return created.version;
    }
    const updated = await this.soClient.update<StoredAttributes>(
      SO_SLO_GLOBAL_SETTINGS_TYPE,
      SLO_GLOBAL_SETTINGS_ID,
      { internal },
      { version }
    );
    return updated.version;
  }

  private parseSettings(stored: StoredSavedObject | undefined): SLOGlobalSettings {
    if (!stored) {
      return {};
    }

    const result = sloGlobalSettingsSchema.safeParse(stored.attributes);
    if (!result.success) {
      this.logger.warn(`Invalid stored global SLO settings: ${result.error.message}`);
      return {};
    }

    return result.data;
  }

  // Each invalid value is left out with a warning, so the API still answers.
  private parseInternal(stored: StoredSavedObject | undefined): InternalRoundingState {
    if (!stored?.attributes.internal) {
      return {};
    }
    const { defaultRounding, roundingSchedule } = stored.attributes.internal;

    const defaultResult = defaultRoundingSchema.optional().safeParse(defaultRounding);
    if (!defaultResult.success) {
      this.logger.warn('Invalid stored default SLI index rounding');
    }

    const scheduleResult = roundingScheduleSchema.optional().safeParse(roundingSchedule);
    if (!scheduleResult.success) {
      this.logger.warn('Invalid stored SLI index rounding schedule');
    }

    return {
      defaultRounding: defaultResult.success ? defaultResult.data : undefined,
      roundingSchedule: scheduleResult.success ? scheduleResult.data : undefined,
    };
  }

  private async findStored(): Promise<StoredSavedObject | undefined> {
    try {
      const { attributes, version } = await this.soClient.get<StoredAttributes>(
        SO_SLO_GLOBAL_SETTINGS_TYPE,
        SLO_GLOBAL_SETTINGS_ID
      );
      return { attributes, version };
    } catch (e) {
      if (SavedObjectsErrorHelpers.isNotFoundError(e)) {
        return undefined;
      }
      throw e;
    }
  }
}
