/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { scRequest } from './client';
import {
  EmptyInputSchema,
  GetScanResultInputSchema,
  LaunchScanInputSchema,
  DEFAULT_SCAN_RESULTS_LIMIT,
  ListScanResultsInputSchema,
  ListScansInputSchema,
  type GetScanResultInput,
  type LaunchScanInput,
  type ListScanResultsInput,
  type ListScansInput,
} from './types';

const SCAN_FIELDS = 'id,uuid,name,description,status,ipList,type,repository,zone,schedule,policy';
const SCAN_RESULT_FIELDS =
  'id,name,description,status,running,importStatus,errorDetails,importErrorDetails,startTime,finishTime,scanDuration,totalIPs,scannedIPs,completedIPs,completedChecks,totalChecks,progress,scan,repository';
const SCAN_RESULT_LIST_FIELDS =
  'id,name,description,status,running,importStatus,scan,repository,startTime,finishTime,scannedIPs,totalIPs';
// An allow-list: for an administrator the scanner fields include its credentials.
const SCANNER_FIELDS = 'id,name,description,status,agentCapable';
const ZONE_FIELDS = 'id,uuid,name,description,ipList,activeScanners,totalScanners,scanners';

type Row = Record<string, unknown>;
interface UsableManageable {
  usable?: Row[];
  manageable?: Row[];
}

/** Applies a change to each list the answer carries (with `filter`, only one). */
const eachList = (lists: UsableManageable, change: (rows: Row[]) => Row[]): UsableManageable =>
  Object.fromEntries(
    (['usable', 'manageable'] as const)
      .filter((key) => lists[key] !== undefined)
      .map((key) => [key, change(lists[key] as Row[])])
  );

export const scanActions: ConnectorSpec['actions'] = {
  listScans: {
    isTool: true,
    scope: 'read',
    description:
      'List scan definitions (id, uuid, name, description, status, targets, type, repository, zone, schedule, policy) in a usable and a manageable list, to find the scan to launch. scope returns only one of the lists; name keeps scans whose name contains the text (case-insensitive).',
    input: ListScansInputSchema,
    handler: async (ctx, input: ListScansInput) => {
      const lists = await scRequest<UsableManageable>(ctx, {
        action: 'listScans',
        method: 'GET',
        path: '/scan',
        params: {
          fields: SCAN_FIELDS,
          ...(input.scope === undefined ? {} : { filter: input.scope }),
        },
      });
      const name = input.name?.toLowerCase();
      return eachList(lists, (rows) =>
        rows.filter(
          (row) => name === undefined || (row.name as string).toLowerCase().includes(name)
        )
      );
    },
  },

  // Starts real scan traffic against the scan's targets.
  launchScan: {
    isTool: false,
    scope: 'write',
    description:
      'Start a scan definition by its id or UUID (from listScans). Returns scanID and the new scanResult (id, status Queued, jobID, repositoryID); follow scanResult.id with getScanResult. Starts real scan traffic against the targets and cannot be undone here.',
    input: LaunchScanInputSchema,
    handler: async (ctx, input: LaunchScanInput) =>
      scRequest(ctx, {
        action: 'launchScan',
        method: 'POST',
        path: `/scan/${encodeURIComponent(input.scanId)}/launch`,
      }),
  },

  getScanResult: {
    isTool: true,
    scope: 'read',
    description:
      'Read one scan result (run) by id: status (Queued, Running, Completed, Error and others), running, import status, error details, start and finish times, scanned and total IPs, progress, and its scan definition and repository. Use it to wait for a scan started with launchScan: its findings can be read with searchVulnerabilities scanResultId once status is Completed and importStatus is Finished, which can be a few minutes after the scan completes.',
    input: GetScanResultInputSchema,
    handler: async (ctx, input: GetScanResultInput) =>
      scRequest(ctx, {
        action: 'getScanResult',
        method: 'GET',
        path: `/scanResult/${encodeURIComponent(input.scanResultId)}`,
        params: { fields: SCAN_RESULT_FIELDS },
      }),
  },

  listScanResults: {
    isTool: true,
    scope: 'read',
    description:
      'List scan results (runs) created in a time window (default the last 30 days), optionally only running or only completed runs and only the runs of one scan definition, in a usable and a manageable list of at most limit rows each. truncated is true when a list had more rows than limit: narrow startTime and endTime, or raise limit, to read the rest. Use it to find the previous run of a scan.',
    input: ListScanResultsInputSchema,
    handler: async (ctx, input: ListScanResultsInput) => {
      const lists = await scRequest<UsableManageable>(ctx, {
        action: 'listScanResults',
        method: 'GET',
        path: '/scanResult',
        params: {
          fields: SCAN_RESULT_LIST_FIELDS,
          ...(input.startTime === undefined ? {} : { startTime: input.startTime }),
          ...(input.endTime === undefined ? {} : { endTime: input.endTime }),
          ...(input.state === undefined ? {} : { filter: input.state }),
        },
      });
      // The API has no scan definition filter, so it is applied here. scan.id is a numeric
      // string, or the number -1 for an imported result.
      const matching = eachList(lists, (rows) =>
        rows.filter(
          (row) => input.scanId === undefined || String((row.scan as Row).id) === input.scanId
        )
      );
      const limit = input.limit ?? DEFAULT_SCAN_RESULTS_LIMIT;
      return {
        // Before the rows, so a cut tool result still carries it.
        truncated: Object.values(matching).some((rows) => rows.length > limit),
        ...eachList(matching, (rows) => rows.slice(0, limit)),
      };
    },
  },

  listScanners: {
    isTool: true,
    scope: 'read',
    description:
      'List scanners (id, name, description, status, agent capable) to see where a scan can run. An administrator sees all scanners; an organization user sees only the agent-capable scanners of the organization, often none.',
    input: EmptyInputSchema,
    handler: async (ctx) => ({
      scanners: await scRequest<Row[]>(ctx, {
        action: 'listScanners',
        method: 'GET',
        path: '/scanner',
        params: { fields: SCANNER_FIELDS },
      }),
    }),
  },

  listScanZones: {
    isTool: true,
    scope: 'read',
    description:
      'List scan zones (id, uuid, name, description, IP ranges, active and total scanners, and the scanners of each zone). With listScanners it shows where a scan can run. Organization users may see no zones.',
    input: EmptyInputSchema,
    handler: async (ctx) => ({
      zones: await scRequest<Row[]>(ctx, {
        action: 'listScanZones',
        method: 'GET',
        path: '/zone',
        params: { fields: ZONE_FIELDS },
      }),
    }),
  },
};
