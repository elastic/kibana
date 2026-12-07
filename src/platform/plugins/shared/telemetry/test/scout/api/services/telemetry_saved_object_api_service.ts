/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KbnClient, ScoutLogger } from '@kbn/scout';
import { measurePerformanceAsync } from '@kbn/scout';
import { TELEMETRY_SAVED_OBJECT_ID, TELEMETRY_SAVED_OBJECT_TYPE } from '../fixtures/constants';

export interface TelemetrySavedObjectAttributes {
  enabled?: boolean | null;
  lastVersionChecked?: string;
  allowChangingOptInStatus?: boolean;
  lastReported?: number;
  userHasSeenNotice?: boolean;
}

export interface TelemetrySavedObjectApiService {
  /** Returns the attributes of the telemetry saved object, or `undefined` when it does not exist. */
  get: () => Promise<TelemetrySavedObjectAttributes | undefined>;
  /** Replaces the telemetry saved object with the given attributes. */
  set: (attributes: TelemetrySavedObjectAttributes) => Promise<void>;
  /** Deletes the telemetry saved object if it exists. */
  delete: () => Promise<void>;
  /** Reads the current state and returns a function that puts it back, deleting the object when there was none. */
  snapshot: () => Promise<() => Promise<void>>;
}

const SAVED_OBJECT_PATH = `/internal/ftr/kbn_client_so/${TELEMETRY_SAVED_OBJECT_TYPE}/${TELEMETRY_SAVED_OBJECT_ID}`;

export const getTelemetrySavedObjectApiService = ({
  log,
  kbnClient,
}: {
  log: ScoutLogger;
  kbnClient: KbnClient;
}): TelemetrySavedObjectApiService => {
  const set: TelemetrySavedObjectApiService['set'] = async (attributes) =>
    measurePerformanceAsync(log, 'telemetrySavedObject.set', async () => {
      await kbnClient.savedObjects.create({
        type: TELEMETRY_SAVED_OBJECT_TYPE,
        id: TELEMETRY_SAVED_OBJECT_ID,
        overwrite: true,
        attributes,
      });
    });

  const deleteSavedObject: TelemetrySavedObjectApiService['delete'] = async () =>
    measurePerformanceAsync(log, 'telemetrySavedObject.delete', async () => {
      await kbnClient.request({ method: 'DELETE', path: SAVED_OBJECT_PATH, ignoreErrors: [404] });
    });

  const get: TelemetrySavedObjectApiService['get'] = async () =>
    measurePerformanceAsync(log, 'telemetrySavedObject.get', async () => {
      const { status, data } = await kbnClient.request<{
        attributes: TelemetrySavedObjectAttributes;
      }>({ method: 'GET', path: SAVED_OBJECT_PATH, ignoreErrors: [404] });
      return status === 404 ? undefined : data.attributes;
    });

  return {
    get,
    set,
    delete: deleteSavedObject,
    snapshot: async () => {
      const attributes = await get();
      return async () => (attributes ? set(attributes) : deleteSavedObject());
    },
  };
};
