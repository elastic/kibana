/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { encodeSegment, fgRequest, isHttpNotFound, isInUseError, toEnvelope } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import {
  CreateFirewallPolicyInputSchema,
  DeleteFirewallPolicyInputSchema,
  MoveFirewallPolicyInputSchema,
  UpdateFirewallPolicyInputSchema,
} from './policy_types';
import type {
  CreateFirewallPolicyInput,
  DeleteFirewallPolicyInput,
  MoveFirewallPolicyInput,
  UpdateFirewallPolicyInput,
} from './policy_types';

/** FortiOS takes a policy list field as objects with a name key. */
const toNameList = (names: string[]): Array<{ name: string }> => names.map((name) => ({ name }));

const vdomLabel = (vdom?: string): string => vdom ?? 'the default virtual domain';

/** Reads the evaluation order, which is what a move changes. */
const readPolicyOrder = async (ctx: ActionContext, vdom?: string): Promise<number[]> => {
  const body = await fgRequest(ctx, {
    action: 'moveFirewallPolicy',
    method: 'GET',
    path: '/cmdb/firewall/policy',
    params: { format: 'policyid' },
    vdom,
  });
  const results = Array.isArray(body.results) ? body.results : [];
  return results
    .map((entry) =>
      entry && typeof entry === 'object' ? (entry as { policyid?: unknown }).policyid : undefined
    )
    .filter((id): id is number => typeof id === 'number');
};

/**
 * Policy actions change how traffic is filtered for everyone behind the firewall, so none of
 * them is offered to agents (isTool false). Workflows and the Run connector API can still call them.
 */
export const policyActions: ConnectorSpec['actions'] = {
  createFirewallPolicy: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createFirewallPolicy,
    input: CreateFirewallPolicyInputSchema,
    handler: async (ctx, input: CreateFirewallPolicyInput) => {
      const body: Record<string, unknown> = {
        action: input.action ?? 'deny',
        schedule: input.schedule,
        srcintf: toNameList(input.srcintf),
        dstintf: toNameList(input.dstintf),
        srcaddr: toNameList(input.srcaddr),
        dstaddr: toNameList(input.dstaddr),
        service: toNameList(input.service),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.logtraffic !== undefined ? { logtraffic: input.logtraffic } : {}),
        ...(input.comments !== undefined ? { comments: input.comments } : {}),
        ...(input.policyid !== undefined ? { policyid: input.policyid } : {}),
      };
      const response = await fgRequest(ctx, {
        action: 'createFirewallPolicy',
        method: 'POST',
        path: '/cmdb/firewall/policy',
        body,
        vdom: input.vdom,
      });
      const mkey = response.mkey;
      const policyid = typeof mkey === 'number' ? mkey : Number(mkey);
      return {
        mkey: mkey ?? null,
        policyid: Number.isFinite(policyid) ? policyid : null,
        action: input.action ?? 'deny',
        placedAt: 'end of the evaluation order',
        ...toEnvelope(response),
      };
    },
  },

  updateFirewallPolicy: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateFirewallPolicy,
    input: UpdateFirewallPolicyInputSchema,
    handler: async (ctx, input: UpdateFirewallPolicyInput) => {
      const body: Record<string, unknown> = {};
      if (input.srcaddr !== undefined) body.srcaddr = toNameList(input.srcaddr);
      if (input.dstaddr !== undefined) body.dstaddr = toNameList(input.dstaddr);
      if (input.status !== undefined) body.status = input.status;
      if (input.comments !== undefined) body.comments = input.comments;

      try {
        const response = await fgRequest(ctx, {
          action: 'updateFirewallPolicy',
          method: 'PUT',
          path: `/cmdb/firewall/policy/${encodeSegment(String(input.policyid))}`,
          body,
          vdom: input.vdom,
        });
        return {
          policyid: input.policyid,
          changedFields: Object.keys(body),
          ...toEnvelope(response),
        };
      } catch (error) {
        if (isHttpNotFound(error)) {
          throw new Error(
            `Firewall policy ${input.policyid} does not exist in ${vdomLabel(input.vdom)}.`
          );
        }
        throw error;
      }
    },
  },

  moveFirewallPolicy: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.moveFirewallPolicy,
    input: MoveFirewallPolicyInputSchema,
    handler: async (ctx, input: MoveFirewallPolicyInput) => {
      const orderBefore = await readPolicyOrder(ctx, input.vdom);
      try {
        await fgRequest(ctx, {
          action: 'moveFirewallPolicy',
          method: 'PUT',
          path: `/cmdb/firewall/policy/${encodeSegment(String(input.policyid))}`,
          params: {
            action: 'move',
            ...(input.before !== undefined ? { before: input.before } : {}),
            ...(input.after !== undefined ? { after: input.after } : {}),
          },
          vdom: input.vdom,
        });
      } catch (error) {
        if (isHttpNotFound(error)) {
          throw new Error(
            `Firewall policy ${
              input.policyid
            } or the policy it should move next to does not exist in ${vdomLabel(input.vdom)}.`
          );
        }
        throw error;
      }
      const orderAfter = await readPolicyOrder(ctx, input.vdom);
      return {
        policyid: input.policyid,
        before: input.before ?? null,
        after: input.after ?? null,
        orderBefore,
        orderAfter,
        orderChanged: orderBefore.join(',') !== orderAfter.join(','),
      };
    },
  },

  deleteFirewallPolicy: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteFirewallPolicy,
    input: DeleteFirewallPolicyInputSchema,
    handler: async (ctx, input: DeleteFirewallPolicyInput) => {
      try {
        const response = await fgRequest(ctx, {
          action: 'deleteFirewallPolicy',
          method: 'DELETE',
          path: `/cmdb/firewall/policy/${encodeSegment(String(input.policyid))}`,
          vdom: input.vdom,
        });
        return {
          policyid: input.policyid,
          deleted: true,
          notFound: false,
          reason: null,
          ...toEnvelope(response),
        };
      } catch (error) {
        if (isHttpNotFound(error)) {
          return {
            policyid: input.policyid,
            deleted: false,
            notFound: true,
            reason: `No firewall policy ${input.policyid} exists in ${vdomLabel(input.vdom)}.`,
            status: null,
            vdom: null,
            version: null,
            build: null,
            serial: null,
          };
        }
        if (isInUseError(error)) {
          return {
            policyid: input.policyid,
            deleted: false,
            notFound: false,
            reason:
              'FortiGate kept the policy: something still references it (error -23). Remove the reference first.',
            status: null,
            vdom: null,
            version: null,
            build: null,
            serial: null,
          };
        }
        throw error;
      }
    },
  },
};
