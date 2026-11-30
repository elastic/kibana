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
import { embeddedList, errorStatus, pingRequest, userPath, withoutLinks } from './client';
import { SESSION_ID_PATTERN, VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { UserIdInput } from './types';
import { UserIdInputSchema } from './types';

/** The user's sessions (PingOne keeps at most 10, so there is no paging). */
const readSessions = async (
  ctx: ActionContext,
  action: string,
  userId: string
): Promise<Array<Record<string, unknown>>> => {
  const { data } = await pingRequest(ctx, {
    action,
    method: 'GET',
    path: `${userPath(ctx, userId)}/sessions`,
    mutating: false,
    notFound: `user ${userId}`,
  });
  return embeddedList(
    data,
    'sessions',
    `${VENDOR} answered ${action} with something that is not a list of sessions${
      action === 'revokeUserSessions' ? '; no session was ended' : ''
    }`
  );
};

export const sessionActions: ConnectorSpec['actions'] = {
  listUserSessions: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listUserSessions,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      const sessions = (await readSessions(ctx, 'listUserSessions', input.userId)).map(
        withoutLinks
      );
      return { userId: input.userId, count: sessions.length, sessions };
    },
  },

  revokeUserSessions: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.revokeUserSessions,
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      // An unknown user fails here with 404: the only ID the caller gives is the user ID.
      const sessions = await readSessions(ctx, 'revokeUserSessions', input.userId);
      const sessionIds = sessions.map((session) => session.id);
      const invalid = sessionIds.filter(
        (id) => typeof id !== 'string' || !SESSION_ID_PATTERN.test(id)
      );
      if (invalid.length > 0) {
        throw new Error(
          `${VENDOR} returned a session without a usable id for user ${input.userId}; no session was ended`
        );
      }
      const deletedSessionIds: string[] = [];
      const alreadyGoneSessionIds: string[] = [];
      for (const sessionId of sessionIds as string[]) {
        try {
          // One session at a time, in list order (at most 10).
          await pingRequest(ctx, {
            action: 'revokeUserSessions',
            method: 'DELETE',
            path: `${userPath(ctx, input.userId)}/sessions/${encodeURIComponent(sessionId)}`,
            mutating: true,
            notFound: `session ${sessionId} of user ${input.userId}`,
          });
          deletedSessionIds.push(sessionId);
        } catch (error) {
          if (errorStatus(error) === 404) {
            // The session ended between the list and the delete.
            alreadyGoneSessionIds.push(sessionId);
            continue;
          }
          const failure = error as PingOneError;
          const notTried = sessionIds.slice(
            deletedSessionIds.length + alreadyGoneSessionIds.length + 1
          );
          failure.message = `Ending session ${sessionId} failed: ${
            failure.message
          } Sessions ended before the failure: ${
            deletedSessionIds.join(', ') || 'none'
          }; already gone: ${alreadyGoneSessionIds.join(', ') || 'none'}; not tried: ${
            notTried.join(', ') || 'none'
          }.`;
          throw failure;
        }
      }
      return {
        userId: input.userId,
        sessionsFound: sessionIds.length,
        deletedCount: deletedSessionIds.length,
        deletedSessionIds,
        alreadyGoneSessionIds,
      };
    },
  },
};
