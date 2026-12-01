/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, embedded, userPath, withoutLinks } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { UserIdInput } from './types';
import { UserIdInputSchema } from './types';

export const sessionActions: ConnectorSpec['actions'] = {
  listUserSessions: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listUserSessions,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      const { data } = await ctx.client.get(apiUrl(ctx, `${userPath(ctx, input.userId)}/sessions`));
      const sessions = embedded(data, 'sessions').map(withoutLinks);
      return { userId: input.userId, count: sessions.length, sessions };
    },
  },

  revokeUserSessions: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.revokeUserSessions,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      const { data } = await ctx.client.get(apiUrl(ctx, `${userPath(ctx, input.userId)}/sessions`));
      const sessionIds = embedded(data, 'sessions')
        .map((session) => session.id)
        .filter((id): id is string => typeof id === 'string');
      const deletedSessionIds: string[] = [];
      // One session at a time (PingOne keeps at most 10); a failure stops here.
      for (const sessionId of sessionIds) {
        await ctx.client.delete(
          apiUrl(ctx, `${userPath(ctx, input.userId)}/sessions/${encodeURIComponent(sessionId)}`)
        );
        deletedSessionIds.push(sessionId);
      }
      return {
        userId: input.userId,
        sessionsFound: sessionIds.length,
        deletedCount: deletedSessionIds.length,
        deletedSessionIds,
      };
    },
  },
};
