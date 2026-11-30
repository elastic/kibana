/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { PingOneError } from './client';
import { pingRequest, stringOrNull, userPath } from './client';
import { MEDIA_TYPES, VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { UnlockUserInput, UserIdInput } from './types';
import { UnlockUserInputSchema, UserIdInputSchema } from './types';

type JsonObject = Record<string, unknown>;

type UnlockOperation = 'password' | 'account';

export interface UnlockResult {
  operation: UnlockOperation;
  ok: boolean;
  /** HTTP status, or null when PingOne gave no answer. */
  status: number | null;
  /** PingOne's error code when the operation failed. */
  code: string | null;
  message: string | null;
}

const UNLOCK = {
  // Password unlock: POST .../users/{id}/password, the same path as other password operations.
  password: {
    suffix: '/password',
    contentType: MEDIA_TYPES.passwordUnlock,
    permission: 'unlockUserPassword',
  },
  // Account unlock: POST .../users/{id}; PingOne answers with the full user.
  account: { suffix: '', contentType: MEDIA_TYPES.accountUnlock, permission: 'unlockUserAccount' },
} as const;

const hasRetryAfter = (error: PingOneError): boolean =>
  Object.entries(error.headers ?? error.response?.headers ?? {}).some(
    ([name, value]) => name.toLowerCase() === 'retry-after' && String(value ?? '').trim() !== ''
  );

/** Runs one unlock operation and reports its outcome instead of throwing. */
const runUnlock = async (
  ctx: ActionContext,
  userId: string,
  operation: UnlockOperation
): Promise<{ result: UnlockResult; data?: JsonObject; error?: PingOneError }> => {
  const { suffix, contentType, permission } = UNLOCK[operation];
  try {
    const { status, data } = await pingRequest<JsonObject>(ctx, {
      // The 403 message names the permission of this operation.
      action: permission,
      method: 'POST',
      path: `${userPath(ctx, userId)}${suffix}`,
      // The media type selects the operation; the body is empty, never JSON.
      headers: { 'Content-Type': contentType },
      mutating: true,
      notFound: `user ${userId}`,
    });
    return { result: { operation, ok: true, status, code: null, message: null }, data };
  } catch (error) {
    const failure = error as PingOneError;
    return {
      result: {
        operation,
        ok: false,
        status: failure.response?.status ?? null,
        code: failure.vendorCodes?.[0] ?? null,
        message: failure.message,
      },
      error: failure,
    };
  }
};

export const credentialActions: ConnectorSpec['actions'] = {
  forcePasswordChange: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.forcePasswordChange,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      const { data } = await pingRequest<JsonObject>(ctx, {
        action: 'forcePasswordChange',
        method: 'POST',
        path: `${userPath(ctx, input.userId)}/password`,
        // The media type selects the operation; the body is empty, never JSON.
        headers: { 'Content-Type': MEDIA_TYPES.forceChange },
        mutating: true,
        notFound: `user ${input.userId}`,
      });
      const body = data && typeof data === 'object' ? data : {};
      return { userId: input.userId, status: stringOrNull(body.status) };
    },
  },

  unlockUser: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.unlockUser,
    input: UnlockUserInputSchema,
    handler: async (ctx, input: UnlockUserInput) => {
      const operations: UnlockOperation[] =
        input.unlockType === 'both' ? ['password', 'account'] : [input.unlockType];
      const outcomes = [];
      // Sequential on purpose: the password unlock runs first, and the account unlock runs even when it failed.
      for (const operation of operations) {
        outcomes.push(await runUnlock(ctx, input.userId, operation));
      }
      const results = outcomes.map(({ result }) => result);
      // Keep the status and headers of the failure that says when to retry (a 429 Retry-After), else the first failure.
      const failed =
        outcomes.find(({ error }) => error !== undefined && hasRetryAfter(error)) ??
        outcomes.find(({ error }) => error !== undefined);
      if (failed?.error) {
        const summary = results
          .map((r) => `${r.operation}: ${r.ok ? `done (${r.status})` : `failed (${r.message})`}`)
          .join('; ');
        throw Object.assign(new Error(`${VENDOR} unlockUser did not complete. ${summary}`), {
          status: failed.error.status,
          statusCode: failed.error.statusCode,
          vendorCodes: failed.error.vendorCodes,
          headers: failed.error.headers,
          response: failed.error.response,
        });
      }
      const accountOutcome = outcomes.find(({ result }) => result.operation === 'account');
      const account =
        accountOutcome?.data && typeof accountOutcome.data.account === 'object'
          ? (accountOutcome.data.account as JsonObject)
          : undefined;
      return {
        userId: input.userId,
        unlockType: input.unlockType,
        operations: results,
        account: { status: account ? stringOrNull(account.status) : null },
      };
    },
  },
};
