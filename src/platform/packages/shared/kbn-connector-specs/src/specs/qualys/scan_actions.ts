/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  child,
  flag,
  joinList,
  parseXml,
  qualysSimple,
  qualysXml,
  rootOf,
  sendRequest,
  text,
  throwOnQualysError,
  toArray,
  type XmlNode,
} from './client';
import {
  MAX_CONTENT_CHARS,
  MAX_RESULT_ROWS,
  REPORT_MAX_BYTES,
  SCAN_NOT_CANCELLABLE_CODE,
  SCAN_REF_PATTERN,
} from './constants';
import {
  CancelScanInputSchema,
  GetScanResultsInputSchema,
  LaunchScanInputSchema,
  ListScansInputSchema,
  type CancelScanInput,
  type GetScanResultsInput,
  type LaunchScanInput,
  type ListScansInput,
} from './types';

const SCAN_PATH = '/api/3.0/fo/scan/';

const scan = (s: XmlNode) => {
  const status = child(s, 'STATUS');
  return {
    ref: text(s.REF),
    title: text(s.TITLE),
    type: text(s.TYPE),
    userLogin: text(s.USER_LOGIN),
    launchDatetime: text(s.LAUNCH_DATETIME),
    duration: text(s.DURATION),
    processed: text(s.PROCESSED) === undefined ? undefined : text(s.PROCESSED) === '1',
    status: { state: text(status?.STATE), subState: text(status?.SUB_STATE) },
    target: text(s.TARGET),
  };
};

const listScans = async (
  ctx: ActionContext,
  action: string,
  params: Record<string, string | undefined>
) => {
  const parsed = await qualysXml(ctx, {
    action,
    method: 'GET',
    path: SCAN_PATH,
    params: { action: 'list', show_status: '1', ...params },
  });
  const response = child(rootOf(parsed, 'SCAN_LIST_OUTPUT', action), 'RESPONSE');
  return toArray(child(response, 'SCAN_LIST')?.SCAN).map(scan);
};

export const scanActions: ConnectorSpec['actions'] = {
  launchScan: {
    isTool: false,
    scope: 'write',
    description:
      'Launch a vulnerability scan on IPs (ip) and/or asset groups (assetGroupIds) with one option profile (optionId or optionTitle). Every call starts a new scan. Returns scanReference at once; poll listScans with scanRef until Finished, then call getScanResults. Qualys skips targets outside the subscription and says so in message.',
    input: LaunchScanInputSchema,
    handler: async (ctx, input: LaunchScanInput) => {
      const { message, items } = await qualysSimple(ctx, {
        action: 'launchScan',
        method: 'POST',
        path: SCAN_PATH,
        params: { action: 'launch' },
        form: {
          scan_title: input.scanTitle,
          ip: input.ip,
          asset_group_ids: input.assetGroupIds,
          option_id: input.optionId,
          option_title: input.optionTitle,
          iscanner_name: input.scannerName,
          priority: input.priority,
        },
      });
      const reference = items.REFERENCE;
      return {
        scanReference: reference && SCAN_REF_PATTERN.test(reference) ? reference : null,
        scanId: items.ID ?? null,
        message,
      };
    },
  },

  listScans: {
    isTool: true,
    scope: 'read',
    description:
      'List vulnerability scans with their state (Running, Paused, Canceled, Finished, Error, Queued, Loading). Filter by scanRef, state, target and launch time; Qualys returns the last 30 days unless launchedAfterDatetime or scanRef is given. Use it to poll a launched scan until Finished.',
    input: ListScansInputSchema,
    handler: async (ctx, input: ListScansInput) => ({
      scans: await listScans(ctx, 'listScans', {
        scan_ref: input.scanRef,
        state: joinList(input.state),
        target: input.target,
        // A scanRef reaches past the default window of the last 30 days.
        launched_after_datetime:
          input.launchedAfterDatetime ?? (input.scanRef ? '2000-01-01' : undefined),
        launched_before_datetime: input.launchedBeforeDatetime,
        show_last: flag(input.showLast),
      }),
    }),
  },

  getScanResults: {
    isTool: true,
    scope: 'read',
    description:
      'Fetch the results of a Finished, Canceled, Paused or Error scan by scanRef. json formats return results rows (ip, dns, qid, result and more), at most 1000; csv formats return content text, at most 250,000 characters. truncated is true when the output was cut. A Qualys answer larger than 10 MiB fails; narrow it with ips.',
    input: GetScanResultsInputSchema,
    handler: async (ctx, input: GetScanResultsInput) => {
      const response = await sendRequest(ctx, {
        action: 'getScanResults',
        method: 'GET',
        path: SCAN_PATH,
        params: {
          action: 'fetch',
          scan_ref: input.scanRef,
          ips: input.ips,
          mode: input.mode,
          output_format: input.outputFormat,
        },
        // Extended results pass the Kibana default response limit of 1 MB; read up to 10 MiB.
        config: { maxContentLength: REPORT_MAX_BYTES },
      });
      const body = String(response.data ?? '');
      // An error (for example a scan that is not in a fetchable state) comes back as XML.
      if (body.trimStart().startsWith('<')) {
        throwOnQualysError('getScanResults', await parseXml('getScanResults', body));
        throw new Error('getScanResults failed: Qualys answered with XML instead of results.');
      }
      if (input.outputFormat.startsWith('csv')) {
        return {
          format: input.outputFormat,
          content: body.slice(0, MAX_CONTENT_CHARS),
          truncated: body.length > MAX_CONTENT_CHARS,
        };
      }
      let rows: unknown;
      try {
        rows = JSON.parse(body);
      } catch {
        throw new Error('getScanResults failed: Qualys did not answer with JSON.');
      }
      if (!Array.isArray(rows)) {
        throw new Error(
          'getScanResults failed: Qualys did not answer with a JSON array of results.'
        );
      }
      return {
        format: input.outputFormat,
        results: rows.slice(0, MAX_RESULT_ROWS),
        totalRows: rows.length,
        truncated: rows.length > MAX_RESULT_ROWS,
      };
    },
  },

  cancelScan: {
    isTool: false,
    scope: 'destroy',
    description:
      'Cancel a Running, Paused or Queued scan by scanRef. Qualys cancels asynchronously: for up to about a minute listScans can show the scan with subState Cancel_Requested before its state is Canceled; poll listScans by scanRef to confirm. When Qualys has no scan with this scanRef that it can cancel (the scan already ended, or the scanRef is unknown), the result is outcome skipped with the Qualys message; call listScans to see the state. A cancelled scan cannot be resumed.',
    input: CancelScanInputSchema,
    handler: async (ctx, input: CancelScanInput) => {
      const response = await sendRequest(ctx, {
        action: 'cancelScan',
        method: 'POST',
        path: SCAN_PATH,
        params: { action: 'cancel' },
        form: { scan_ref: input.scanRef },
      });
      const parsed = await parseXml('cancelScan', String(response.data ?? ''));
      const answer = child(child(parsed, 'SIMPLE_RETURN'), 'RESPONSE');
      // One call cannot tell a scan that already ended from an unknown scanRef: Qualys answers 15000 for both.
      if (text(answer?.CODE) === SCAN_NOT_CANCELLABLE_CODE) {
        return { outcome: 'skipped', scanRef: input.scanRef, message: text(answer?.TEXT) };
      }
      throwOnQualysError('cancelScan', parsed);
      // Any answer other than a SIMPLE_RETURN fails.
      rootOf(parsed, 'SIMPLE_RETURN', 'cancelScan');
      return { outcome: 'cancelled', scanRef: input.scanRef, message: text(answer?.TEXT) };
    },
  },
};
