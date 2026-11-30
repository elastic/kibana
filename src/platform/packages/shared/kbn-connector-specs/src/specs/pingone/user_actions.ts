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
import {
  embedded,
  environmentPath,
  errorStatus,
  pingRequest,
  scimString,
  stringOrNull,
  userPath,
} from './client';
import { UUID_PATTERN, VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { GetUserInput, UserIdInput } from './types';
import { GetUserInputSchema, UserIdInputSchema } from './types';

type JsonObject = Record<string, unknown>;

const objectOrEmpty = (value: unknown): JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};

/** Finds the one user whose username or email equals the value; fails on none or several. */
const resolveUserId = async (
  ctx: ActionContext,
  field: 'username' | 'email',
  value: string
): Promise<string> => {
  const { data } = await pingRequest(ctx, {
    action: 'getUser',
    method: 'GET',
    path: `${environmentPath(ctx)}/users`,
    // limit 2 only detects a second match; eq is the only operator used.
    params: { filter: `${field} eq ${scimString(value)}`, limit: 2 },
    mutating: false,
  });
  const users = embedded(data, 'users');
  if (users.length === 0) {
    throw new Error(
      `${VENDOR} has no user with ${field} ${JSON.stringify(value)} in this environment`
    );
  }
  if (users.length > 1) {
    throw new Error(
      `More than one ${VENDOR} user has ${field} ${JSON.stringify(value)}; give the userId instead`
    );
  }
  const id = users[0].id;
  if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
    throw new Error(
      `${VENDOR} returned a user without a valid id (UUID) for ${field} ${JSON.stringify(value)}`
    );
  }
  return id;
};

/** The password state, or null and the reason when PingOne refuses to show it (403). */
const readCredentialState = async (ctx: ActionContext, userId: string) => {
  try {
    const { data } = await pingRequest<JsonObject>(ctx, {
      action: 'getUser',
      method: 'GET',
      path: `${userPath(ctx, userId)}/password`,
      mutating: false,
      notFound: `user ${userId}`,
    });
    const body = objectOrEmpty(data);
    return {
      credentialState: {
        status: stringOrNull(body.status),
        lastChangedAt: stringOrNull(body.lastChangedAt),
      },
      credentialStateError: null,
    };
  } catch (error) {
    if (errorStatus(error) !== 403) throw error;
    return {
      credentialState: null,
      credentialStateError: {
        status: 403,
        code: (error as PingOneError).vendorCodes?.[0] ?? null,
        message:
          'The worker application may not read the password state (it needs dir:read:userPassword on this user).',
      },
    };
  }
};

const setEnabled = async (ctx: ActionContext, action: string, userId: string, enabled: boolean) => {
  const { data, status } = await pingRequest<JsonObject>(ctx, {
    action,
    method: 'PUT',
    path: `${userPath(ctx, userId)}/enabled`,
    data: { enabled },
    mutating: true,
    notFound: `user ${userId}`,
  });
  // PingOne documents 204 with no body: the value sent is then the result.
  if (status === 204) return { userId, enabled };
  const returned = objectOrEmpty(data).enabled;
  if (typeof returned !== 'boolean') {
    // Any other 2xx without the value does not confirm the change: never report it as done.
    throw new Error(
      `${VENDOR} answered ${action} with HTTP ${status} and no enabled value, so the change is not confirmed; read the user to check`
    );
  }
  return { userId, enabled: returned };
};

export const userActions: ConnectorSpec['actions'] = {
  getUser: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getUser,
    input: GetUserInputSchema,
    handler: async (ctx, input: GetUserInput) => {
      let userId = input.userId;
      if (userId === undefined) {
        userId =
          input.username !== undefined
            ? await resolveUserId(ctx, 'username', input.username)
            : await resolveUserId(ctx, 'email', input.email ?? '');
      }
      const { data } = await pingRequest<JsonObject>(ctx, {
        action: 'getUser',
        method: 'GET',
        path: userPath(ctx, userId),
        mutating: false,
        notFound: `user ${userId}`,
      });
      const user = objectOrEmpty(data);
      const lifecycle = objectOrEmpty(user.lifecycle);
      const account = objectOrEmpty(user.account);
      const population = objectOrEmpty(user.population);
      const credential = await readCredentialState(ctx, userId);
      return {
        id: stringOrNull(user.id) ?? userId,
        username: stringOrNull(user.username),
        email: stringOrNull(user.email),
        enabled: typeof user.enabled === 'boolean' ? user.enabled : null,
        lifecycle: { status: stringOrNull(lifecycle.status) },
        account: {
          status: stringOrNull(account.status),
          canAuthenticate:
            typeof account.canAuthenticate === 'boolean' ? account.canAuthenticate : null,
        },
        mfaEnabled: typeof user.mfaEnabled === 'boolean' ? user.mfaEnabled : null,
        population: { id: stringOrNull(population.id) },
        ...credential,
      };
    },
  },

  disableUser: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.disableUser,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => setEnabled(ctx, 'disableUser', input.userId, false),
  },

  enableUser: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.enableUser,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => setEnabled(ctx, 'enableUser', input.userId, true),
  },
};
