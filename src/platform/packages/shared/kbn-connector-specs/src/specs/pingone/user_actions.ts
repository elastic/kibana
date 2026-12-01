/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  apiUrl,
  embedded,
  environmentPath,
  objectOrEmpty,
  scimString,
  stringOrNull,
  userPath,
} from './client';
import { VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { GetUserInput, UserIdInput } from './types';
import { GetUserInputSchema, UserIdInputSchema } from './types';

/** Finds the one user whose username or email equals the value; fails on none or several. */
const resolveUserId = async (
  ctx: ActionContext,
  field: 'username' | 'email',
  value: string
): Promise<string> => {
  const { data } = await ctx.client.get(apiUrl(ctx, `${environmentPath(ctx)}/users`), {
    // limit 2 only detects a second match.
    params: { filter: `${field} eq ${scimString(value)}`, limit: 2 },
  });
  const users = embedded(data, 'users');
  if (users.length !== 1 || typeof users[0].id !== 'string') {
    throw new Error(
      users.length === 0
        ? `${VENDOR} has no user with ${field} ${JSON.stringify(value)} in this environment`
        : `More than one ${VENDOR} user has ${field} ${JSON.stringify(
            value
          )}; give the userId instead`
    );
  }
  return users[0].id;
};

/** The password state, or null and the reason when PingOne refuses to show it (403). */
const readCredentialState = async (ctx: ActionContext, userId: string) => {
  try {
    const { data } = await ctx.client.get(apiUrl(ctx, `${userPath(ctx, userId)}/password`));
    const body = objectOrEmpty(data);
    return {
      credentialState: {
        status: stringOrNull(body.status),
        lastChangedAt: stringOrNull(body.lastChangedAt),
      },
      credentialStateError: null,
    };
  } catch (error) {
    const { response } = error as AxiosError<{ code?: string }>;
    if (response?.status !== 403) throw error;
    return {
      credentialState: null,
      credentialStateError: {
        status: 403,
        code: response.data?.code ?? null,
        message:
          'The worker application may not read the password state (it needs dir:read:userPassword on this user).',
      },
    };
  }
};

const setEnabled = async (ctx: ActionContext, userId: string, enabled: boolean) => {
  await ctx.client.put(apiUrl(ctx, `${userPath(ctx, userId)}/enabled`), { enabled });
  return { userId, enabled };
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
      const { data } = await ctx.client.get(apiUrl(ctx, userPath(ctx, userId)));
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
    handler: async (ctx, input: UserIdInput) => setEnabled(ctx, input.userId, false),
  },

  enableUser: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.enableUser,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => setEnabled(ctx, input.userId, true),
  },
};
