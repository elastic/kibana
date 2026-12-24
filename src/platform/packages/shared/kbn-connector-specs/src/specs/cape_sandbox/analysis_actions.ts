/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { Download } from './client';
import { download, getJson, parseJsonBody, throwIfCapeError } from './client';
import { BYTES_PER_MB, MAX_DOWNLOAD_MB } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { GetDroppedFilesInput, GetReportInput, TaskInput } from './types';
import {
  GetDroppedFilesInputSchema,
  GetReportInputSchema,
  NoInputSchema,
  TaskInputSchema,
} from './types';

const MAX_DOWNLOAD_BYTES = MAX_DOWNLOAD_MB * BYTES_PER_MB;

/** A binary download: a JSON answer is the CAPE error envelope, never the file. */
const fileResult = (action: string, taskId: number, file: Download, defaultName: string) => {
  if (file.contentType.includes('application/json')) {
    throwIfCapeError(action, parseJsonBody(action, file));
    throw new Error(`${action}: CAPE answered JSON instead of the file`);
  }
  return {
    taskId,
    fileName: file.fileName ?? defaultName,
    contentType: file.contentType || 'application/octet-stream',
    sizeBytes: file.body.byteLength,
    contentBase64: file.body.toString('base64'),
  };
};

const getReport = async (ctx: ActionContext, input: GetReportInput) => {
  const file = await download(
    ctx,
    'getReport',
    ['tasks', 'get', 'report', input.taskId, input.reportFormat],
    input.maxBytes,
    undefined,
    'Use reportFormat litereport for the smaller report.'
  );
  const report = parseJsonBody('getReport', file);
  // The report and the error envelope share application/json; a report always has info.
  const envelope = report as Record<string, unknown> | null;
  if (envelope && typeof envelope.error_value === 'string' && !('info' in envelope)) {
    throwIfCapeError('getReport', envelope);
  }
  return report;
};

export const analysisActions: ConnectorSpec['actions'] = {
  getReport: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getReport,
    input: GetReportInputSchema,
    handler: getReport,
  },

  getPcap: {
    isTool: false,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getPcap,
    input: TaskInputSchema,
    handler: async (ctx, input: TaskInput) =>
      fileResult(
        'getPcap',
        input.taskId,
        await download(ctx, 'getPcap', ['tasks', 'get', 'pcap', input.taskId], MAX_DOWNLOAD_BYTES),
        `${input.taskId}_dump.pcap`
      ),
  },

  getDroppedFiles: {
    isTool: false,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getDroppedFiles,
    input: GetDroppedFilesInputSchema,
    handler: async (ctx, input: GetDroppedFilesInput) =>
      fileResult(
        'getDroppedFiles',
        input.taskId,
        // CAPE compares whole MB rounded down, so the byte limit is checked here too.
        await download(
          ctx,
          'getDroppedFiles',
          ['tasks', 'get', 'dropped', input.taskId],
          input.maxSizeMb * BYTES_PER_MB,
          { max_size: input.maxSizeMb }
        ),
        `${input.taskId}_dropped.zip`
      ),
  },

  listMachines: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listMachines,
    input: NoInputSchema,
    handler: async (ctx) => getJson(ctx, 'listMachines', ['machines', 'list']),
  },

  getStatus: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getStatus,
    input: NoInputSchema,
    handler: async (ctx) => getJson(ctx, 'getStatus', ['cuckoo', 'status']),
  },
};
