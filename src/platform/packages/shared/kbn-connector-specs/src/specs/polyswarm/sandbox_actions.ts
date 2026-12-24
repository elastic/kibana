/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import {
  apiUrl,
  communityOf,
  compactSandboxTask,
  resultOf,
  send,
  startedId,
  submit,
} from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  SandboxArtifactInput,
  SandboxFileInput,
  SandboxTaskLatestInput,
  SandboxTaskStatusInput,
  SandboxUrlInput,
} from './types';
import {
  EmptyInputSchema,
  SandboxArtifactInputSchema,
  SandboxFileInputSchema,
  SandboxTaskLatestInputSchema,
  SandboxTaskStatusInputSchema,
  SandboxUrlInputSchema,
} from './types';

const SANDBOX_TASK = apiUrl('/sandbox/sandboxtask');
const SANDBOX_UPLOAD_PATH = '/sandbox/sandboxtask/instance';

export const sandboxActions: ConnectorSpec['actions'] = {
  listSandboxProviders: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listSandboxProviders,
    input: EmptyInputSchema,
    handler: async (ctx) => {
      const { data } = await send(ctx, 'listSandboxProviders', {
        method: 'GET',
        url: apiUrl('/sandbox/provider/list'),
      });
      return { providers: resultOf(data) ?? null };
    },
  },

  sandboxFile: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.sandboxFile,
    input: SandboxFileInputSchema,
    handler: async (ctx, input: SandboxFileInput) => {
      const community = communityOf(ctx, input.community);
      const { id, result } = await submit(ctx, {
        action: 'sandboxFile',
        path: SANDBOX_UPLOAD_PATH,
        body: {
          artifact_name: input.fileName,
          artifact_type: 'FILE',
          community,
          provider_slug: input.providerSlug,
          vm_slug: input.vmSlug,
          ...(input.archiveType
            ? { preprocessing: { type: input.archiveType, password: input.archivePassword } }
            : {}),
        },
        content: Buffer.from(input.contentBase64, 'base64'),
        community,
      });
      return { sandboxTaskId: id, result };
    },
  },

  sandboxUrl: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.sandboxUrl,
    input: SandboxUrlInputSchema,
    handler: async (ctx, input: SandboxUrlInput) => {
      const community = communityOf(ctx, input.community);
      const { id, result } = await submit(ctx, {
        action: 'sandboxUrl',
        path: SANDBOX_UPLOAD_PATH,
        body: {
          artifact_name: input.url,
          artifact_type: 'URL',
          community,
          provider_slug: input.providerSlug,
          vm_slug: input.vmSlug,
          browser: input.browser,
        },
        content: input.url,
        community,
      });
      return { sandboxTaskId: id, result };
    },
  },

  sandboxArtifact: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.sandboxArtifact,
    input: SandboxArtifactInputSchema,
    handler: async (ctx, input: SandboxArtifactInput) => {
      const community = communityOf(ctx, input.community);
      const { data } = await send(ctx, 'sandboxArtifact', {
        method: 'POST',
        url: SANDBOX_TASK,
        data: {
          artifact_id: input.artifactId,
          provider_slug: input.providerSlug,
          vm_slug: input.vmSlug,
          network_enabled: input.networkEnabled,
          community,
        },
      });
      const result = resultOf(data) ?? null;
      return { sandboxTaskId: startedId(result, 'sandboxArtifact', 'sandbox task id'), result };
    },
  },

  sandboxTaskStatus: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.sandboxTaskStatus,
    input: SandboxTaskStatusInputSchema,
    handler: async (ctx, input: SandboxTaskStatusInput) => {
      const { data } = await send(ctx, 'sandboxTaskStatus', {
        method: 'GET',
        url: SANDBOX_TASK,
        params: {
          sandbox_task_id: input.sandboxTaskId,
          community: communityOf(ctx, input.community),
        },
      });
      return compactSandboxTask(resultOf(data) ?? null);
    },
  },

  sandboxTaskLatest: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.sandboxTaskLatest,
    input: SandboxTaskLatestInputSchema,
    handler: async (ctx, input: SandboxTaskLatestInput) => {
      const { data } = await send(ctx, 'sandboxTaskLatest', {
        method: 'GET',
        url: apiUrl('/sandbox/sandboxtask/latest'),
        params: {
          sha256: input.sha256,
          sandbox: input.sandbox,
          community: communityOf(ctx, input.community),
        },
      });
      return compactSandboxTask(resultOf(data) ?? null);
    },
  },
};
