/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SavedObjectsErrorHelpers,
  type Logger,
  type SavedObjectsClientContract,
} from '@kbn/core/server';
import { DEFAULT_APDEX_THRESHOLD, type ApdexThreshold } from '../../../common/apdex';
import {
  APPLICATION_SETTINGS_SO_TYPE,
  applicationSettingsAttributesSchema,
  applicationSettingsId,
  type ApplicationSettingsAttributes,
} from '../../saved_objects';
import { describeError } from '../helpers/errors';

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

/**
 * The saved thresholds of `serviceNames`, read by id in one request, for a list of applications.
 * A setting that can't be read or doesn't validate leaves its application at the default, so one
 * bad object never fails the list.
 */
export const getApdexThresholds = async (
  client: SavedObjectsClientContract,
  serviceNames: readonly string[],
  logger: Logger
): Promise<ApdexThresholdResolver> => {
  const thresholds = new Map<string, number>();
  if (serviceNames.length > 0) {
    const namespace = client.getCurrentNamespace();
    const { saved_objects: savedObjects } = await client.bulkGet<ApplicationSettingsAttributes>(
      serviceNames.map((serviceName) => ({
        type: APPLICATION_SETTINGS_SO_TYPE,
        id: applicationSettingsId(serviceName, namespace),
      }))
    );
    // `bulkGet` answers in the order of the request.
    serviceNames.forEach((serviceName, index) => {
      const { attributes, error } = savedObjects[index] ?? {};
      if (error) {
        if (error.statusCode !== 404) {
          logger.warn(`Could not read the Apdex threshold of ${serviceName}: ${error.message}`);
        }
        return;
      }
      try {
        const { apdexThresholdMs } = applicationSettingsAttributesSchema.validate(attributes);
        thresholds.set(serviceName, apdexThresholdMs);
      } catch (validationError) {
        logger.warn(
          `Ignoring the invalid Apdex threshold of ${serviceName}: ${describeError(validationError)}`
        );
      }
    });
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
