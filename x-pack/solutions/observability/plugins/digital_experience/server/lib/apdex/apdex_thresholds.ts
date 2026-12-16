/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers, type SavedObjectsClientContract } from '@kbn/core/server';
import { DEFAULT_APDEX_THRESHOLD_MS, type ApdexThreshold } from '../../../common/apdex';
import {
  APPLICATION_SETTINGS_SO_TYPE,
  applicationSettingsAttributesSchema,
  applicationSettingsId,
  type ApplicationSettingsAttributes,
} from '../../saved_objects';

const DEFAULT_THRESHOLD: ApdexThreshold = {
  thresholdMs: DEFAULT_APDEX_THRESHOLD_MS,
  isDefault: true,
};

const MAX_APPLICATION_SETTINGS = 1000;

/** The Apdex threshold of an application, the default while none is saved. */
export const getApdexThreshold = async (
  client: SavedObjectsClientContract,
  serviceName: string
): Promise<ApdexThreshold> => {
  try {
    const { attributes } = await client.get(
      APPLICATION_SETTINGS_SO_TYPE,
      applicationSettingsId(serviceName)
    );
    const { apdexThresholdMs } = applicationSettingsAttributesSchema.validate(attributes);
    return { thresholdMs: apdexThresholdMs, isDefault: false };
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return DEFAULT_THRESHOLD;
    }
    throw error;
  }
};

/** The threshold of each application, with the distinct values that are saved. */
export type ApdexThresholdResolver = ((serviceName: string) => ApdexThreshold) & {
  savedThresholdsMs: number[];
};

/** Reads every saved threshold at once, for lists of applications. */
export const getApdexThresholds = async (
  client: SavedObjectsClientContract
): Promise<ApdexThresholdResolver> => {
  const { saved_objects: savedObjects } = await client.find<ApplicationSettingsAttributes>({
    type: APPLICATION_SETTINGS_SO_TYPE,
    perPage: MAX_APPLICATION_SETTINGS,
  });
  const thresholds = new Map<string, number>();
  for (const { attributes } of savedObjects) {
    const { serviceName, apdexThresholdMs } =
      applicationSettingsAttributesSchema.validate(attributes);
    thresholds.set(serviceName, apdexThresholdMs);
  }
  const resolve = (serviceName: string): ApdexThreshold => {
    const thresholdMs = thresholds.get(serviceName);
    return thresholdMs === undefined ? DEFAULT_THRESHOLD : { thresholdMs, isDefault: false };
  };
  return Object.assign(resolve, { savedThresholdsMs: [...new Set(thresholds.values())] });
};

/** Saves the threshold of an application, or with `null` removes it so the default applies. */
export const saveApdexThreshold = async (
  client: SavedObjectsClientContract,
  serviceName: string,
  thresholdMs: number | null
): Promise<ApdexThreshold> => {
  const id = applicationSettingsId(serviceName);
  if (thresholdMs === null) {
    try {
      await client.delete(APPLICATION_SETTINGS_SO_TYPE, id);
    } catch (error) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
        throw error;
      }
    }
    return DEFAULT_THRESHOLD;
  }
  await client.create<ApplicationSettingsAttributes>(
    APPLICATION_SETTINGS_SO_TYPE,
    { serviceName, apdexThresholdMs: thresholdMs },
    { id, overwrite: true }
  );
  return { thresholdMs, isDefault: false };
};
