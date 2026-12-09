/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { NightshiftScanStatusAttributes } from '../saved_objects/scan_status_saved_object';
import { createScanStatusStore, type ScanStatusSavedObjectsClient } from './scan_status_store';

/** A scan status store over a saved objects client that keeps the objects in memory. */
export const setupScanStatusStore = () => {
  const objects = new Map<string, NightshiftScanStatusAttributes>();
  let writes = 0;
  const client = {
    get: async (type: string, id: string) => {
      const found = objects.get(id);
      if (!found) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
      }
      return { id, type, attributes: structuredClone(found), references: [] };
    },
    create: async (
      type: string,
      attributes: NightshiftScanStatusAttributes,
      options: { id: string }
    ) => {
      writes += 1;
      objects.set(options.id, structuredClone(attributes));
      return { id: options.id, type, attributes, references: [] };
    },
    find: async () => ({
      saved_objects: [...objects.entries()].map(([id, attributes]) => ({
        id,
        attributes: structuredClone(attributes),
      })),
    }),
  } as unknown as ScanStatusSavedObjectsClient;
  return {
    store: createScanStatusStore({ client }),
    objects,
    writes: () => writes,
  };
};

/** Lets the background work (runners, chained saves) settle. */
export const settle = async (times = 5) => {
  for (let i = 0; i < times; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};
