/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { MAX_SCAN_HISTORY, type SourceScanStatus } from '../../common/source_scan';
import {
  NIGHTSHIFT_SCAN_STATUS_SO_TYPE,
  scanStatusObjectId,
  type NightshiftScanStatusAttributes,
} from '../saved_objects/scan_status_saved_object';

/** The few calls the store makes, so a test can hand it a fake. */
export type ScanStatusSavedObjectsClient = Pick<
  SavedObjectsClientContract,
  'get' | 'create' | 'find'
>;

/** The saved scans of one space. */
export interface ScanStatusStore {
  /** Every connector that has scanned in the space, with its scans newest first. */
  list: () => Promise<NightshiftScanStatusAttributes[]>;
  /** One connector's scans, or undefined when it never scanned. */
  get: (source: string, connectorId: string) => Promise<NightshiftScanStatusAttributes | undefined>;
  /**
   * Saves a scan's status: replaces the scan with the same id, or puts it first. The oldest past
   * MAX_SCAN_HISTORY are dropped.
   */
  save: (status: SourceScanStatus) => Promise<void>;
}

/** The connectors a space holds scans for: a handful, so one page is all of them. */
const MAX_CONNECTORS = 100;

export const createScanStatusStore = ({
  client,
}: {
  client: ScanStatusSavedObjectsClient;
}): ScanStatusStore => {
  const get = async (source: string, connectorId: string) => {
    try {
      return (
        await client.get<NightshiftScanStatusAttributes>(
          NIGHTSHIFT_SCAN_STATUS_SO_TYPE,
          scanStatusObjectId(source, connectorId)
        )
      ).attributes;
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  };

  return {
    get,
    list: async () =>
      (
        await client.find<NightshiftScanStatusAttributes>({
          type: NIGHTSHIFT_SCAN_STATUS_SO_TYPE,
          perPage: MAX_CONNECTORS,
        })
      ).saved_objects.map(({ attributes }) => attributes),
    save: async (status) => {
      const existing = await get(status.source, status.connector_id);
      const scans = [...(existing?.scans ?? [])];
      const index = scans.findIndex(({ scan_id: id }) => id === status.scan_id);
      if (index >= 0) {
        scans[index] = status;
      } else {
        scans.unshift(status);
      }
      const connectorName = status.connector_name ?? existing?.connector_name;
      // One writer per connector (the scan's own throttled updater), so the last write wins.
      await client.create<NightshiftScanStatusAttributes>(
        NIGHTSHIFT_SCAN_STATUS_SO_TYPE,
        {
          source: status.source,
          connector_id: status.connector_id,
          ...(connectorName ? { connector_name: connectorName } : {}),
          scans: scans.slice(0, MAX_SCAN_HISTORY),
        },
        { id: scanStatusObjectId(status.source, status.connector_id), overwrite: true }
      );
    },
  };
};
