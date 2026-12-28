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

/** The settings objects already warned of, so a bad one is logged once, not on every request. */
const warnedSettings = new Set<string>();

const warnOnce = (logger: Logger, id: string, message: string) => {
  if (!warnedSettings.has(id)) {
    warnedSettings.add(id);
    logger.warn(message);
  }
};

/**
 * The threshold saved in the settings object `id`, or the default, with a warning, when it can't be
 * read or doesn't validate: one bad object, e.g. from an import, never fails a page.
 */
const toThreshold = (
  id: string,
  serviceName: string,
  { attributes, error }: { attributes?: unknown; error?: { statusCode: number; message: string } },
  logger: Logger
): ApdexThreshold => {
  if (error) {
    if (error.statusCode !== 404) {
      warnOnce(
        logger,
        id,
        `Could not read the Apdex threshold of ${serviceName}: ${error.message}`
      );
    }
    return DEFAULT_APDEX_THRESHOLD;
  }
  try {
    const { apdexThresholdMs } = applicationSettingsAttributesSchema.validate(attributes);
    return { thresholdMs: apdexThresholdMs, isDefault: false };
  } catch (validationError) {
    warnOnce(
      logger,
      id,
      `Ignoring the invalid Apdex threshold of ${serviceName}: ${describeError(validationError)}`
    );
    return DEFAULT_APDEX_THRESHOLD;
  }
};

/** The Apdex threshold of an application, the default while none is saved or it is unreadable. */
export const getApdexThreshold = async (
  client: SavedObjectsClientContract,
  serviceName: string,
  logger: Logger
): Promise<ApdexThreshold> => {
  const id = applicationSettingsId(serviceName, client.getCurrentNamespace());
  try {
    const { attributes } = await client.get(APPLICATION_SETTINGS_SO_TYPE, id);
    return toThreshold(id, serviceName, { attributes }, logger);
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return DEFAULT_APDEX_THRESHOLD;
    }
    if (SavedObjectsErrorHelpers.isForbiddenError(error)) {
      const message = describeError(error);
      return toThreshold(id, serviceName, { error: { statusCode: 403, message } }, logger);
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
 * A setting that can't be read or doesn't validate leaves its application at the default, as
 * `getApdexThreshold` does, so one bad object never fails the list.
 */
export const getApdexThresholds = async (
  client: SavedObjectsClientContract,
  serviceNames: readonly string[],
  logger: Logger
): Promise<ApdexThresholdResolver> => {
  const thresholds = new Map<string, number>();
  if (serviceNames.length > 0) {
    const namespace = client.getCurrentNamespace();
    const ids = serviceNames.map((serviceName) => applicationSettingsId(serviceName, namespace));
    const savedObjects = await client
      .bulkGet<ApplicationSettingsAttributes>(
        ids.map((id) => ({ type: APPLICATION_SETTINGS_SO_TYPE, id }))
      )
      .then(
        ({ saved_objects: objects }) => objects,
        (error) => {
          // Without the read privilege on the type, the security extension fails the whole request.
          if (!SavedObjectsErrorHelpers.isForbiddenError(error)) {
            throw error;
          }
          warnOnce(
            logger,
            APPLICATION_SETTINGS_SO_TYPE,
            `Could not read the Apdex thresholds: ${describeError(error)}`
          );
          return [];
        }
      );
    // `bulkGet` answers in the order of the request.
    savedObjects.forEach((savedObject, index) => {
      const serviceName = serviceNames[index];
      const { thresholdMs, isDefault } = toThreshold(ids[index], serviceName, savedObject, logger);
      if (!isDefault) {
        thresholds.set(serviceName, thresholdMs);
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
