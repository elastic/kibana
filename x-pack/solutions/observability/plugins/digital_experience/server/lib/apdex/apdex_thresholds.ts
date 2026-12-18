/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers, type SavedObjectsClientContract } from '@kbn/core/server';
import { DEFAULT_APDEX_THRESHOLD, type ApdexThreshold } from '../../../common/apdex';
import {
  APPLICATION_SETTINGS_SO_TYPE,
  applicationSettingsAttributesSchema,
  applicationSettingsId,
  type ApplicationSettingsAttributes,
} from '../../saved_objects';

const APPLICATION_SETTINGS_PAGE_SIZE = 1000;

/** The Apdex threshold of an application, the default while none is saved. */
export const getApdexThreshold = async (
  client: SavedObjectsClientContract,
  serviceName: string
): Promise<ApdexThreshold> => {
  try {
    const { attributes } = await client.get(
      APPLICATION_SETTINGS_SO_TYPE,
      applicationSettingsId(serviceName, client.getCurrentNamespace())
    );
    const { apdexThresholdMs } = applicationSettingsAttributesSchema.validate(attributes);
    return { thresholdMs: apdexThresholdMs, isDefault: false };
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return DEFAULT_APDEX_THRESHOLD;
    }
    throw error;
  }
};

/** The threshold of each application, with the saved threshold of each application that has one. */
export type ApdexThresholdResolver = ((serviceName: string) => ApdexThreshold) & {
  savedThresholds: ReadonlyMap<string, number>;
};

/** Reads every saved threshold of the space, page by page, for lists of applications. */
export const getApdexThresholds = async (
  client: SavedObjectsClientContract
): Promise<ApdexThresholdResolver> => {
  const thresholds = new Map<string, number>();
  const finder = client.createPointInTimeFinder<ApplicationSettingsAttributes>({
    type: APPLICATION_SETTINGS_SO_TYPE,
    perPage: APPLICATION_SETTINGS_PAGE_SIZE,
  });
  const namespace = client.getCurrentNamespace();
  try {
    for await (const { saved_objects: savedObjects } of finder.find()) {
      for (const { id, attributes } of savedObjects) {
        const { serviceName, apdexThresholdMs } =
          applicationSettingsAttributesSchema.validate(attributes);
        // The id is what `getApdexThreshold` reads, so an object under another id, such as one
        // saved before the id held the space, is skipped rather than shown in the list alone.
        if (id === applicationSettingsId(serviceName, namespace)) {
          thresholds.set(serviceName, apdexThresholdMs);
        }
      }
    }
  } finally {
    await finder.close();
  }
  const resolve = (serviceName: string): ApdexThreshold => {
    const thresholdMs = thresholds.get(serviceName);
    return thresholdMs === undefined ? DEFAULT_APDEX_THRESHOLD : { thresholdMs, isDefault: false };
  };
  return Object.assign(resolve, { savedThresholds: thresholds });
};

/** Saves the threshold of an application, or with `null` removes it so the default applies. */
export const saveApdexThreshold = async (
  client: SavedObjectsClientContract,
  serviceName: string,
  thresholdMs: number | null
): Promise<ApdexThreshold> => {
  const id = applicationSettingsId(serviceName, client.getCurrentNamespace());
  if (thresholdMs === null) {
    try {
      await client.delete(APPLICATION_SETTINGS_SO_TYPE, id);
    } catch (error) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
        throw error;
      }
    }
    return DEFAULT_APDEX_THRESHOLD;
  }
  await client.create<ApplicationSettingsAttributes>(
    APPLICATION_SETTINGS_SO_TYPE,
    { serviceName, apdexThresholdMs: thresholdMs },
    { id, overwrite: true }
  );
  return { thresholdMs, isDefault: false };
};
