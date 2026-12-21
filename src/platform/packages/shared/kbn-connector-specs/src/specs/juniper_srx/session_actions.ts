/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  answerMessage,
  answerRoot,
  buildXml,
  capItems,
  describeAnswer,
  junosText,
  responseOf,
  rpcRequest,
  setting,
  toArray,
  type RpcAnswer,
} from './client';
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

const endpoint = (flow: Record<string, unknown> | undefined, side: 'source' | 'destination') => ({
  address: junosText(flow?.[`${side}-address`]),
  port: junosText(flow?.[`${side}-port`]),
});

/**
 * One live session, reduced to the fields a caller acts on, so a page stays an agent-safe size.
 * The device files the endpoints under `flow-information`, one element per direction, and the
 * first one is the wing that opened the session, so its source is the client.
 */
const toSession = (session: Record<string, unknown>) => {
  const [flow] = toArray(session['flow-information']);
  return {
    sessionId: junosText(session['session-identifier']),
    policy: junosText(session.policy),
    source: endpoint(flow, 'source'),
    destination: endpoint(flow, 'destination'),
  };
};

/**
 * How many sessions the device said it cleared. The device answers a clear with
 * `<clear-flow-session-information><cleared-flow-session-count>`, not with the sentence the
 * documentation describes, so the element is read and no text is matched.
 */
const sessionsClearedFrom = (answer: RpcAnswer): number | undefined => {
  const [root] = answerRoot(answer);
  const reported = junosText(root?.['cleared-flow-session-count']);
  if (reported === undefined) return undefined;
  const count = Number(reported);
  return Number.isInteger(count) ? count : undefined;
};

/**
 * Refuses a prefix broad enough to cut a whole subnet by mistake. A prefix length of 0 is already
 * refused by the input schema and no setting can allow it; this wider guard defaults to refusing
 * and is the only thing the connector setting can turn off.
 */
const checkPrefixBreadth = (ctx: ActionContext, action: string, ipAddress: string): void => {
  const length = prefixLengthOf(ipAddress);
  if (length === undefined) return;
  const narrowest = isIpv6(ipAddress) ? MIN_IPV6_CLEAR_PREFIX : MIN_IPV4_CLEAR_PREFIX;
  if (length >= narrowest) return;
  if (setting(ctx, 'broadSessionClear') === 'allow') return;
  throw new Error(
    `Juniper SRX ${action}: ${ipAddress} is broader than /${narrowest} and would cut the sessions of a whole subnet. Use a narrower prefix, or set "Clearing sessions for a broad prefix" to allow in the connector settings.`
  );
};

const clearBody = (direction: 'source' | 'destination', ipAddress: string): string =>
  buildXml({
    name: RPC.flowSessionClear,
    children: [{ name: `${direction}-prefix`, text: ipAddress }],
  });

export const sessionActions: ConnectorSpec['actions'] = {
  listActiveSessions: {
    isTool: true,
    scope: 'read',
    description:
      'List the live firewall sessions that match an address or prefix. At least one of sourceIp and destinationIp is required: without a filter the device lists every session on the box, and Juniper documents no paging or size limit for that answer. Returns the session identifier, the policy that admitted the session and both endpoints, with the count and whether the answer was cut at the limit. Sends one request.',
    input: ListActiveSessionsInputSchema,
    handler: async (ctx, input: ListActiveSessionsInput) => {
      const answer = await rpcRequest(ctx, {
        action: 'listActiveSessions',
        json: true,
        body: buildXml({
          name: RPC.flowSessionRead,
          children: [
            ...(input.sourceIp === undefined
              ? []
              : [{ name: 'source-prefix', text: input.sourceIp }]),
            ...(input.destinationIp === undefined
              ? []
              : [{ name: 'destination-prefix', text: input.destinationIp }]),
          ],
        }),
      });
      const [root] = answerRoot(answer);
      const sessions = toArray(root?.['flow-session']).map((session) => toSession(session));
      const page = capItems(sessions, input.limit);
      return {
        count: page.items.length,
        // What the device itself said it displayed, which is what the cap was applied to.
        reportedCount: junosText(root?.['displayed-session-count']),
        truncated: page.truncated,
        sessions: page.items,
      };
    },
  },

  clearSession: {
    // Not an agent tool: terminating live sessions cannot be undone and the framework enforces no
    // per-call confirmation for scope: 'destroy'. Workflows and the API can still call it.
    isTool: false,
    scope: 'destroy',
    description:
      'Terminate the live firewall sessions of an IP address or prefix. This takes effect immediately and cannot be undone: matching connections are cut and clients have to reconnect. direction source, the default, is one request. direction both clears the source side and then the destination side as TWO SEQUENTIAL requests and is NOT atomic, so one side can succeed while the other fails; a failure on the source side stops the action and a failure on the destination side afterwards is reported as an error naming both outcomes. When the device does not report how many sessions it cleared, the action fails with an error that names what was sent and what the device answered, and never reports the side as cleared. Running the action again is safe. A prefix length of 0 is always refused, and a prefix broader than a /24 (a /120 for IPv6) is refused unless the connector settings allow it.',
    input: ClearSessionInputSchema,
    handler: async (ctx, input: ClearSessionInput) => {
      const action = 'clearSession';
      checkPrefixBreadth(ctx, action, input.ipAddress);

      const sides: Array<'source' | 'destination'> =
        input.direction === 'both' ? ['source', 'destination'] : [input.direction];
      const results: Array<{
        direction: string;
        status: string;
        sessionsCleared?: number;
        message?: string;
      }> = [];
      let sessionsCleared = 0;

      for (const [position, side] of sides.entries()) {
        try {
          const answer = await rpcRequest(ctx, {
            action,
            body: clearBody(side, input.ipAddress),
          });
          const cleared = sessionsClearedFrom(answer);
          if (cleared === undefined) {
            throw new Error(
              `Juniper SRX ${action}: the device did not report how many sessions it cleared (no cleared-flow-session-count in its answer), so the ${side} side is not reported as cleared. Sent: clear-flow-session ${side}-prefix ${input.ipAddress}. The device answered: ${describeAnswer(answer)}. Run listActiveSessions to see whether the sessions are gone.`
            );
          }
          sessionsCleared += cleared;
          results.push({
            direction: side,
            status: 'cleared',
            sessionsCleared: cleared,
            message: answerMessage(answer),
          });
        } catch (sideError) {
          if (position === 0) throw sideError;
          // The status of a failed request stays readable on the error the caller receives.
          throw Object.assign(
            new Error(
              `Juniper SRX ${action}: the source side was cleared for ${input.ipAddress} but the destination side was refused or not confirmed, so the two sides are now in different states. Run the action again with direction destination. Device answer: ${String(
                (sideError as Error).message
              )}`,
              { cause: sideError }
            ),
            responseOf(sideError)
          );
        }
      }

      return {
        results,
        sessionsCleared,
        complete: results.every((result) => result.status === 'cleared'),
      };
    },
  },
};
