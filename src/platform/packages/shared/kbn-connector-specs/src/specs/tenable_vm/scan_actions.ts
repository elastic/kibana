/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { segment, tenableRequest } from './client';
import type {
  GetScanHistoryInput,
  GetScanResultsInput,
  LaunchScanInput,
  ListScansInput,
  ScanIdInput,
} from './types';
import {
  GetScanHistoryInputSchema,
  GetScanResultsInputSchema,
  LaunchScanInputSchema,
  ListScannersInputSchema,
  ListScansInputSchema,
  ScanIdInputSchema,
} from './types';

export const scanActions: ConnectorSpec['actions'] = {
  listScans: {
    isTool: true,
    scope: 'read',
    description:
      'List the scans the user can see: id, schedule_uuid, name, status, owner, enabled and last_modification_date, plus the folders. Optional filters: folderId, lastModificationDate and the start-time window of the latest run. Use a scan id with getScan, getScanResults or getScanHistory.',
    input: ListScansInputSchema,
    handler: async (ctx, input: ListScansInput) => {
      const { data } = await tenableRequest(ctx, 'listScans', {
        method: 'GET',
        url: '/scans',
        params: {
          folder_id: input.folderId,
          last_modification_date: input.lastModificationDate,
          started_from: input.startedFrom,
          started_to: input.startedTo,
        },
      });
      return data;
    },
  },

  getScan: {
    isTool: true,
    scope: 'read',
    description:
      'Get the latest status of one scan (pending, running, completed, stopped, canceled, aborted and others). The light call to check a running scan.',
    input: ScanIdInputSchema,
    handler: async (ctx, { scanId }: ScanIdInput) => {
      const { data } = await tenableRequest(ctx, 'getScan', {
        method: 'GET',
        url: `/scans/${segment(scanId)}/latest-status`,
      });
      return data;
    },
  },

  launchScan: {
    isTool: false,
    scope: 'write',
    description:
      'Launch a configured scan now. altTargets replaces the saved targets for this run; rollover scans only the targets a timed-out earlier run did not reach. Returns scan_uuid of the new run; check it with getScan. Every call starts a new run.',
    input: LaunchScanInputSchema,
    handler: async (ctx, { scanId, altTargets, rollover }: LaunchScanInput) => {
      const { data } = await tenableRequest(ctx, 'launchScan', {
        method: 'POST',
        url: `/scans/${segment(scanId)}/launch`,
        data: {
          ...(altTargets ? { alt_targets: altTargets } : {}),
          ...(rollover !== undefined ? { rollover } : {}),
        },
      });
      return data;
    },
  },

  getScanResults: {
    isTool: true,
    scope: 'read',
    description:
      'Get the results of a scan run: info (status, targets, start and end time), hosts with their finding counts, vulnerabilities by plugin and the run history. The latest run by default; historyId selects an earlier run from getScanHistory. Runs older than 35 days are archived (info.is_archived true) and have no hosts or vulnerabilities.',
    input: GetScanResultsInputSchema,
    handler: async (ctx, { scanId, historyId }: GetScanResultsInput) => {
      const { data } = await tenableRequest<Record<string, unknown>>(ctx, 'getScanResults', {
        method: 'GET',
        url: `/scans/${segment(scanId)}`,
        params: { history_id: historyId },
      });
      // The static filter catalog is most of the response and is no use to an agent.
      const results = { ...data };
      delete results.filters;
      return results;
    },
  },

  getScanHistory: {
    isTool: true,
    scope: 'read',
    description:
      'List the earlier runs of a scan (id, scan_uuid, status, start and end time) with offset and limit paging; pagination.total is the number of runs. Use a run id as historyId in getScanResults to compare runs.',
    input: GetScanHistoryInputSchema,
    handler: async (ctx, { scanId, limit, offset, sort, excludeRollover }: GetScanHistoryInput) => {
      const { data } = await tenableRequest(ctx, 'getScanHistory', {
        method: 'GET',
        url: `/scans/${segment(scanId)}/history`,
        params: { limit, offset, sort, exclude_rollover: excludeRollover },
      });
      return data;
    },
  },

  stopScan: {
    isTool: false,
    scope: 'destroy',
    description:
      'Stop a scan whose run is pending, running or resuming. The stop is queued; check getScan until the run is stopped or canceled. A stopped run cannot be resumed. A scan in another state fails with HTTP 409.',
    input: ScanIdInputSchema,
    handler: async (ctx, { scanId }: ScanIdInput) => {
      await tenableRequest(ctx, 'stopScan', {
        method: 'POST',
        url: `/scans/${segment(scanId)}/stop`,
      });
      return { scanId: String(scanId), stopRequested: true };
    },
  },

  listScanners: {
    isTool: true,
    scope: 'read',
    description:
      'List the scanners and scanner groups of the account: id, uuid, name, type, status, network and linked state. Needs the Scan Manager role.',
    input: ListScannersInputSchema,
    handler: async (ctx) => {
      const { data } = await tenableRequest<{ scanners?: Array<Record<string, unknown>> }>(
        ctx,
        'listScanners',
        {
          method: 'GET',
          url: '/scanners',
        }
      );
      // Leave out the scanner linking key and the license details of every scanner.
      const scanners = data?.scanners;
      return {
        ...data,
        scanners: (Array.isArray(scanners) ? scanners : []).map((scanner) => {
          const rest = { ...scanner };
          delete rest.key;
          delete rest.license;
          return rest;
        }),
      };
    },
  },
};
