/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { buildRpc, capItems, list, rpcRequest, setting, text, type XmlElement } from './client';
import { RPC } from './constants';
import {
  ClearSessionInputSchema,
  isIpv6,
  ListActiveSessionsInputSchema,
  MIN_IPV4_CLEAR_PREFIX,
  MIN_IPV6_CLEAR_PREFIX,
  prefixLengthOf,
  type ClearSessionInput,
  type ListActiveSessionsInput,
} from './types';

/** One live session. The first `flow-information` wing opened the session: its source is the client. */
const toSession = (element: unknown) => {
  const session = element as XmlElement;
  const flow = list(session['flow-information'])[0] as XmlElement | undefined;
  return {
    sessionId: text(session['session-identifier']),
    policy: text(session.policy),
    source: { address: text(flow?.['source-address']), port: text(flow?.['source-port']) },
    destination: {
      address: text(flow?.['destination-address']),
      port: text(flow?.['destination-port']),
    },
  };
};

/** Refuses a prefix broad enough to cut a whole subnet, unless the connector settings allow it. */
const checkPrefixBreadth = (ctx: ActionContext, ipAddress: string): void => {
  const length = prefixLengthOf(ipAddress);
  const narrowest = isIpv6(ipAddress) ? MIN_IPV6_CLEAR_PREFIX : MIN_IPV4_CLEAR_PREFIX;
  if (length === undefined || length >= narrowest) return;
  if (setting(ctx, 'broadSessionClear') === 'allow') return;
  throw new Error(
    `Juniper SRX clearSession: ${ipAddress} is broader than /${narrowest} and would cut the sessions of a whole subnet. Use a narrower prefix, or set "Clearing sessions for a broad prefix" to allow in the connector settings.`
  );
};

export const sessionActions: ConnectorSpec['actions'] = {
  listActiveSessions: {
    isTool: true,
    scope: 'read',
    description:
      'List the live firewall sessions that match an address or prefix. At least one of sourceIp and destinationIp is required, and a prefix length of 0 is refused, because the device would list every session on the box. Returns the session identifier, the policy that admitted the session and both endpoints, with the count and whether the answer was cut at the limit. Sends one request.',
    input: ListActiveSessionsInputSchema,
    handler: async (ctx, input: ListActiveSessionsInput) => {
      const reply = await rpcRequest(
        ctx,
        'listActiveSessions',
        buildRpc(RPC.flowSessionRead, {
          ...(input.sourceIp === undefined ? {} : { 'source-prefix': input.sourceIp }),
          ...(input.destinationIp === undefined
            ? {}
            : { 'destination-prefix': input.destinationIp }),
        })
      );
      const page = capItems(list(reply.root['flow-session']).map(toSession), input.limit);
      return {
        count: page.items.length,
        reportedCount: text(reply.root['displayed-session-count']),
        truncated: page.truncated,
        sessions: page.items,
      };
    },
  },

  clearSession: {
    // Not an agent tool: terminating live sessions cannot be undone. Workflows and the API can
    // still call it.
    isTool: false,
    scope: 'destroy',
    description:
      'Terminate the live firewall sessions whose source (the default) or destination matches an IP address or prefix. This takes effect immediately and cannot be undone: matching connections are cut and clients have to reconnect. To clear both sides, call the action once per direction. A prefix length of 0 is always refused, and a prefix broader than a /24 (a /120 for IPv6) is refused unless the connector settings allow it. Sends one request. Returns the number of sessions the device cleared.',
    input: ClearSessionInputSchema,
    handler: async (ctx, input: ClearSessionInput) => {
      checkPrefixBreadth(ctx, input.ipAddress);
      const reply = await rpcRequest(
        ctx,
        'clearSession',
        buildRpc(RPC.flowSessionClear, { [`${input.direction}-prefix`]: input.ipAddress })
      );
      const cleared = text(reply.root['cleared-flow-session-count']);
      return {
        direction: input.direction,
        sessionsCleared: cleared === undefined ? undefined : Number(cleared),
        warnings: reply.warnings,
      };
    },
  },
};
