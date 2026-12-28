/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { idiraRequest } from './client';
import {
  ListSessionsInputSchema,
  SessionIdInputSchema,
  type ListSessionsInput,
  type SessionIdInput,
} from './types';

/** Live sessions and recordings take the same filters. */
const sessionParams = (input: ListSessionsInput) => ({
  FromTime: input.fromTime,
  ToTime: input.toTime,
  Safe: input.safeName,
  Search: input.search || undefined,
  Activities: input.activities || undefined,
  Sort: input.sort,
  offset: input.offset,
  Limit: input.limit,
});

/** Terminates, suspends or resumes a live privileged session. The answer is empty. */
const controlSession = async (
  ctx: ActionContext,
  sessionId: string,
  operation: 'Terminate' | 'Suspend' | 'Resume'
) => {
  await idiraRequest(ctx, {
    method: 'POST',
    path: `/LiveSessions/${encodeURIComponent(sessionId)}/${operation}`,
  });
  return { sessionId };
};

export const sessionActions: ConnectorSpec['actions'] = {
  listLiveSessions: {
    isTool: true,
    scope: 'read',
    description:
      'List the live privileged sessions running through the session manager (PSM), to find a session to watch, suspend or end. Filter by start time (fromTime, toTime as Unix seconds), safeName, search keywords (vault user, account user name, target address) or activities; sort by "-RiskScore" to put the riskiest session first. Returns one page: LiveSessions (sessions as PAM SaaS returns them, with SessionGuid (the ID that ends, suspends or resumes the session), User, AccountUsername, AccountAddress, SafeName, Protocol, Start, RiskScore, CanTerminate and CanSuspend), and Total (all matching items). While offset plus the items read is below Total, call again with offset raised by the page size.',
    input: ListSessionsInputSchema,
    handler: async (ctx, input: ListSessionsInput) =>
      idiraRequest(ctx, { method: 'GET', path: '/LiveSessions', params: sessionParams(input) }),
  },

  terminateSession: {
    // Not offered to agents: it disconnects a privileged user from the target at once.
    isTool: false,
    scope: 'destroy',
    description:
      'End a live privileged session (PSM) by its SessionGuid from listLiveSessions: the user is disconnected from the target at once, which cuts off an attacker connected through the vault. PSM for SSH sessions cannot be ended this way. Returns sessionId. The service user must be in "Terminating Live Sessions Users and Groups" and the tenant must have AllowPSMNotifications set to Yes; CanTerminate in listLiveSessions tells whether it can end that session.',
    input: SessionIdInputSchema,
    handler: async (ctx, input: SessionIdInput) =>
      controlSession(ctx, input.sessionId, 'Terminate'),
  },

  suspendSession: {
    // Not offered to agents: it freezes a privileged user's session.
    isTool: false,
    scope: 'destroy',
    description:
      'Suspend a live privileged session (PSM) by its SessionGuid from listLiveSessions: the user stays connected but cannot interact with the target until the session is resumed, so a session can be frozen for review before deciding whether to end it. PSM for SSH sessions cannot be suspended. Returns sessionId. Reverse with resumeSession. The service user must be in "Suspending Live Sessions Users and Groups" and the tenant must have AllowPSMNotifications set to Yes; CanSuspend in listLiveSessions tells whether it can suspend that session.',
    input: SessionIdInputSchema,
    handler: async (ctx, input: SessionIdInput) => controlSession(ctx, input.sessionId, 'Suspend'),
  },

  resumeSession: {
    // Not offered to agents: it gives a suspended user control of the target again.
    isTool: false,
    scope: 'destroy',
    description:
      'Resume a suspended live privileged session (PSM) by its SessionGuid, giving the user control of the target again. Returns sessionId. Needs the same rights as suspendSession.',
    input: SessionIdInputSchema,
    handler: async (ctx, input: SessionIdInput) => controlSession(ctx, input.sessionId, 'Resume'),
  },

  listRecordings: {
    isTool: true,
    scope: 'read',
    description:
      'List recorded (ended) privileged sessions, to attach session evidence to an investigation. Takes the same filters as listLiveSessions: fromTime, toTime (Unix seconds), safeName, search keywords (vault user, account user name, target address), activities and sort. Returns one page: Recordings (recordings as PAM SaaS returns them, with SessionID, SessionGuid, User, AccountUsername, AccountAddress, SafeName, Protocol, Start, End, Duration, RiskScore and RecordingFiles, the metadata of each recording file), and Total (all matching items). While offset plus the items read is below Total, call again with offset raised by the page size. Returns metadata only: the recording itself is a video stream and is watched in the PAM SaaS portal.',
    input: ListSessionsInputSchema,
    handler: async (ctx, input: ListSessionsInput) =>
      idiraRequest(ctx, { method: 'GET', path: '/Recordings', params: sessionParams(input) }),
  },
};
