/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, getJson, readJson } from './client';
import { MAX_SEARCH_ROWS } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  DeleteTaskInput,
  GetFileByHashInput,
  SubmitFileInput,
  SubmitUrlInput,
  TaskInput,
} from './types';
import {
  DeleteTaskInputSchema,
  GetFileByHashInputSchema,
  SubmitFileInputSchema,
  SubmitUrlInputSchema,
  TaskInputSchema,
} from './types';

type AnalysisOptions = Omit<SubmitUrlInput, 'url'>;

/** The CAPE field names of the optional analysis inputs that are set. */
const analysisFields = (input: AnalysisOptions): Record<string, string | number | boolean> => {
  const fields: Record<string, string | number | boolean | undefined> = {
    machine: input.machine,
    platform: input.platform,
    package: input.package,
    timeout: input.timeout,
    priority: input.priority,
    options: input.options,
    tags: input.tags,
    custom: input.custom,
    memory: input.memory,
    enforce_timeout: input.enforceTimeout,
  };
  return Object.fromEntries(
    Object.entries(fields).filter(
      (entry): entry is [string, string | number | boolean] => entry[1] !== undefined
    )
  );
};

export const taskActions: ConnectorSpec['actions'] = {
  submitFile: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.submitFile,
    input: SubmitFileInputSchema,
    handler: async (ctx, input: SubmitFileInput) => {
      const { content, fileName, ...options } = input;
      const form = new FormData();
      form.append('file', new Blob([Buffer.from(content, 'base64')]), fileName);
      for (const [name, value] of Object.entries(analysisFields(options))) {
        form.append(name, String(value));
      }
      return readJson(
        'submitFile',
        await ctx.client.post(apiUrl(ctx, 'tasks', 'create', 'file'), form)
      );
    },
  },

  submitUrl: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.submitUrl,
    input: SubmitUrlInputSchema,
    handler: async (ctx, input: SubmitUrlInput) => {
      const { url, ...options } = input;
      return readJson(
        'submitUrl',
        await ctx.client.post(apiUrl(ctx, 'tasks', 'create', 'url'), {
          url,
          ...analysisFields(options),
        })
      );
    },
  },

  getTaskStatus: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getTaskStatus,
    input: TaskInputSchema,
    handler: async (ctx, input: TaskInput) =>
      getJson(ctx, 'getTaskStatus', ['tasks', 'status', input.taskId]),
  },

  getFileByHash: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getFileByHash,
    input: GetFileByHashInputSchema,
    handler: async (ctx, input: GetFileByHashInput) => {
      // The CAPE search matches lower-case hex only: an upper-case hash finds nothing.
      const body = await getJson(ctx, 'getFileByHash', [
        'tasks',
        'search',
        input.hashType,
        input.hash.toLowerCase(),
      ]);
      if (!Array.isArray(body.data)) {
        throw new Error('getFileByHash: unexpected CAPE answer, no data list');
      }
      const tasks: unknown[] = body.data;
      return {
        total: tasks.length,
        truncated: tasks.length > MAX_SEARCH_ROWS,
        data: tasks.slice(0, MAX_SEARCH_ROWS),
      };
    },
  },

  deleteTask: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteTask,
    input: DeleteTaskInputSchema,
    handler: async (ctx, input: DeleteTaskInput) =>
      getJson(ctx, 'deleteTask', ['tasks', 'delete', input.taskId]),
  },
};
