/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginStartContract as ActionsPluginStartContract } from '@kbn/actions-plugin/server';
import { SUB_ACTION } from '@kbn/connector-schemas/ssh_host';
import type { VerifiedSshIdentity } from '@kbn/connector-schemas/ssh_host';
import type { KibanaRequest } from '@kbn/core/server';
import { ExecutionError } from '@kbn/workflows/server';

export class RemoteJobOutcomeUnknownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RemoteJobOutcomeUnknownError';
  }
}

export const SSH_IDENTITY_UNKNOWN_MESSAGE =
  'The SSH account or verified host key does not match the launch, so the remote job outcome is unknown.';

export interface RemoteCommandResult {
  stdout: string;
  stderr: string;
  code: number;
  outcome?: 'unknown';
}

export interface ConnectorCallContext {
  connectorId: string;
  request: KibanaRequest<unknown, unknown, unknown>;
  actionsStart: ActionsPluginStartContract | undefined;
  abortSignal?: AbortSignal;
}

export async function executeSubAction<T>(params: {
  connectorId: string;
  request: KibanaRequest<unknown, unknown, unknown>;
  actionsStart: ActionsPluginStartContract | undefined;
  subAction: string;
  subActionParams: Record<string, unknown>;
  abortSignal?: AbortSignal;
}): Promise<T> {
  const { connectorId, request, actionsStart, subAction, subActionParams, abortSignal } = params;

  if (!actionsStart) {
    throw new Error('Actions plugin is not available');
  }

  const actionsClient = await actionsStart.getActionsClientWithRequest(request);

  const result = await actionsClient.execute({
    actionId: connectorId,
    params: { subAction, subActionParams },
    signal: abortSignal,
  });

  if (result.status === 'error') {
    throw new ExecutionError({
      type: 'ConnectorExecutionError',
      message:
        result.serviceMessage ??
        result.message ??
        'Unknown error executing sub-action in connector',
      details: { ...result },
    });
  }

  return result.data as T;
}

/** The pinned account and host key, or null when the connector cannot name a verified server. */
export async function describeVerifiedIdentity(
  ctx: ConnectorCallContext
): Promise<VerifiedSshIdentity | null> {
  const result = await executeSubAction<{ identity: VerifiedSshIdentity | null }>({
    ...ctx,
    subAction: SUB_ACTION.DescribeIdentity,
    subActionParams: {},
  });
  return result.identity;
}

export async function execScript(
  ctx: ConnectorCallContext,
  script: string,
  expectIdentity?: VerifiedSshIdentity
): Promise<RemoteCommandResult> {
  return executeSubAction({
    ...ctx,
    subAction: SUB_ACTION.Exec,
    subActionParams: {
      script,
      ...(expectIdentity ? { expectIdentity } : {}),
    },
  });
}

const throwIfIdentityUnknown = (result: RemoteCommandResult | undefined): void => {
  if (result?.outcome === 'unknown') {
    throw new RemoteJobOutcomeUnknownError(SSH_IDENTITY_UNKNOWN_MESSAGE);
  }
};

export async function uploadFile(
  ctx: ConnectorCallContext,
  params: { remotePath: string; content: string; expectIdentity?: VerifiedSshIdentity }
): Promise<void> {
  const result = await executeSubAction<RemoteCommandResult>({
    ...ctx,
    subAction: SUB_ACTION.UploadFile,
    subActionParams: {
      remotePath: params.remotePath,
      content: Buffer.from(params.content).toString('base64'),
      encoding: 'base64',
      ...(params.expectIdentity ? { expectIdentity: params.expectIdentity } : {}),
    },
  });
  throwIfIdentityUnknown(result);
}

export async function downloadFile(
  ctx: ConnectorCallContext,
  remotePath: string,
  maxBytes: number
): Promise<string> {
  const result = await executeSubAction<{ content: string; encoding: 'base64' }>({
    ...ctx,
    subAction: SUB_ACTION.DownloadFile,
    subActionParams: { remotePath, maxBytes },
  });
  return Buffer.from(result.content, 'base64').toString('utf-8');
}
