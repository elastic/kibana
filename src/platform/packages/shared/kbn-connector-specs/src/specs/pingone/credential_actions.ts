/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, objectOrEmpty, stringOrNull, userPath } from './client';
import { MEDIA_TYPES } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { UnlockUserInput, UserIdInput } from './types';
import { UnlockUserInputSchema, UserIdInputSchema } from './types';

export const credentialActions: ConnectorSpec['actions'] = {
  forcePasswordChange: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.forcePasswordChange,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      // The media type selects the operation; the body is empty, never JSON.
      const { data } = await ctx.client.post(
        apiUrl(ctx, `${userPath(ctx, input.userId)}/password`),
        undefined,
        { headers: { 'Content-Type': MEDIA_TYPES.forceChange } }
      );
      return { userId: input.userId, status: stringOrNull(objectOrEmpty(data).status) };
    },
  },

  unlockUser: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.unlockUser,
    input: UnlockUserInputSchema,
    handler: async (ctx, input: UnlockUserInput) => {
      const operations: Array<{ operation: 'password' | 'account'; status: number }> = [];
      let accountStatus: string | null = null;
      // Password first, then account; a failure throws.
      if (input.unlockType !== 'account') {
        const { status } = await ctx.client.post(
          apiUrl(ctx, `${userPath(ctx, input.userId)}/password`),
          undefined,
          { headers: { 'Content-Type': MEDIA_TYPES.passwordUnlock } }
        );
        operations.push({ operation: 'password', status });
      }
      if (input.unlockType !== 'password') {
        // PingOne answers the account unlock with the full user.
        const { status, data } = await ctx.client.post(
          apiUrl(ctx, userPath(ctx, input.userId)),
          undefined,
          { headers: { 'Content-Type': MEDIA_TYPES.accountUnlock } }
        );
        operations.push({ operation: 'account', status });
        accountStatus = stringOrNull(objectOrEmpty(objectOrEmpty(data).account).status);
      }
      return {
        userId: input.userId,
        unlockType: input.unlockType,
        operations,
        account: { status: accountStatus },
      };
    },
  },
};
