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
import type { RoundingSchedule } from '../sli_rounding_schedule/rounding_schedule';
import { isValidRoundingSchedule } from '../sli_rounding_schedule/rounding_schedule';
import { roundingScheduleSchema } from '../sli_rounding_schedule/rounding_schedule_store';

// The installer-owned `internal` block is read apart from the settings blocks.
type StoredAttributes = StoredSLOGlobalSettings & {
  internal?: { roundingSchedule?: RoundingSchedule };
};

export interface SLOGlobalSettingsRepository {
  get(): Promise<SLOGlobalSettings>;
  getRoundingSchedule(): Promise<RoundingSchedule | undefined>;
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

  /** Returns the SLI index rounding schedule written by the resource installer, or none when it is missing or invalid. */
  async getRoundingSchedule(): Promise<RoundingSchedule | undefined> {
    const stored = await this.findStored();
    if (!stored?.internal) {
      return undefined;
    }

    const result = roundingScheduleSchema.optional().safeParse(stored.internal.roundingSchedule);
    if (!result.success || (result.data && !isValidRoundingSchedule(result.data))) {
      this.logger.warn('Invalid stored SLI index rounding schedule');
      return undefined;
    }
    return result.data;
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
