/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { Logger } from '@kbn/core/server';
import { sloGlobalSettingsSchema } from '@kbn/slo-schema';
import type {
  SLOGlobalSettings,
  SLOGlobalSettingsUpdate,
  StoredSLOGlobalSettings,
} from '../../domain/models';
import { SLO_GLOBAL_SETTINGS_ID, SO_SLO_GLOBAL_SETTINGS_TYPE } from '../../saved_objects';
import type { DatedSliIndexRounding } from '../../../common/constants';
import type { RoundingSchedule } from '../sli_rounding_schedule/rounding_schedule';
import { isValidRoundingSchedule } from '../sli_rounding_schedule/rounding_schedule';
import {
  datedSliIndexRoundingSchema,
  roundingScheduleSchema,
} from '../sli_rounding_schedule/rounding_schedule_store';

// The installer-owned `internal` block is read apart from the settings blocks.
type StoredAttributes = StoredSLOGlobalSettings & {
  internal?: { defaultRounding?: DatedSliIndexRounding; roundingSchedule?: RoundingSchedule };
};

// What the resource installer wrote: each value is undefined until it is computed, or when it is invalid.
export interface InstalledRounding {
  defaultRounding?: DatedSliIndexRounding;
  schedule?: RoundingSchedule;
}

export interface SLOGlobalSettingsRepository {
  get(): Promise<SLOGlobalSettings>;
  getInstalledRounding(): Promise<InstalledRounding>;
  save(update: SLOGlobalSettingsUpdate): Promise<SLOGlobalSettings>;
}

export class DefaultSLOGlobalSettingsRepository implements SLOGlobalSettingsRepository {
  constructor(
    private soClient: SavedObjectsClientContract,
    private logger: Logger
  ) {}

  /** Returns the stored settings, or none when the saved object is missing or invalid. */
  async get(): Promise<SLOGlobalSettings> {
    const stored = await this.findStored();
    if (!stored) {
      return {};
    }

    const result = sloGlobalSettingsSchema.safeParse(stored);
    if (!result.success) {
      this.logger.warn(`Invalid stored global SLO settings: ${result.error.message}`);
      return {};
    }

    return result.data;
  }

  /** Returns the default rounding and the rounding schedule written by the resource installer. */
  async getInstalledRounding(): Promise<InstalledRounding> {
    const stored = await this.findStored();
    if (!stored?.internal) {
      return {};
    }
    const { defaultRounding, roundingSchedule } = stored.internal;

    const defaultResult = datedSliIndexRoundingSchema.optional().safeParse(defaultRounding);
    if (!defaultResult.success) {
      this.logger.warn('Invalid stored default SLI index rounding');
    }

    const scheduleResult = roundingScheduleSchema.optional().safeParse(roundingSchedule);
    const isValidSchedule =
      scheduleResult.success &&
      (scheduleResult.data === undefined || isValidRoundingSchedule(scheduleResult.data));
    if (!isValidSchedule) {
      this.logger.warn('Invalid stored SLI index rounding schedule');
    }

    return {
      defaultRounding: defaultResult.success ? defaultResult.data : undefined,
      schedule: isValidSchedule ? scheduleResult.data : undefined,
    };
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

  private async findStored(): Promise<StoredAttributes | undefined> {
    try {
      const { attributes } = await this.soClient.get<StoredAttributes>(
        SO_SLO_GLOBAL_SETTINGS_TYPE,
        SLO_GLOBAL_SETTINGS_ID
      );
      return attributes;
    } catch (e) {
      if (SavedObjectsErrorHelpers.isNotFoundError(e)) {
        return undefined;
      }
      throw e;
    }
  }
}
