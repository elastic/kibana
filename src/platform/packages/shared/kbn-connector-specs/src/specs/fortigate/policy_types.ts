/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_POLICY_ID } from './constants';
import { nonBlankString, vdomField } from './types';

const MAX_REFERENCE_NAME = 79;
const MAX_INTERFACE_LIST = 35;
const MAX_ADDRESS_LIST = 79;

const nameListField = (max: number, what: string) =>
  z.array(nonBlankString(MAX_REFERENCE_NAME)).min(1).max(max).describe(what);

const policyIdField = (what: string) => z.int().min(1).max(MAX_POLICY_ID).describe(what);

export const CreateFirewallPolicyInputSchema = lazySchema(() =>
  z
    .object({
      name: nonBlankString(35)
        .optional()
        .describe(
          'Policy name. Some units require one; the unit message is passed on when it does.'
        ),
      srcintf: nameListField(
        MAX_INTERFACE_LIST,
        'Names of the incoming interfaces, for example port1.'
      ),
      dstintf: nameListField(
        MAX_INTERFACE_LIST,
        'Names of the outgoing interfaces, for example port2.'
      ),
      srcaddr: nameListField(
        MAX_ADDRESS_LIST,
        'Names of the source address objects or groups, for example all.'
      ),
      dstaddr: nameListField(
        MAX_ADDRESS_LIST,
        'Names of the destination address objects or groups, for example a blocklist address group.'
      ),
      service: nameListField(
        MAX_ADDRESS_LIST,
        'Names of the services the policy matches, for example ALL.'
      ),
      schedule: nonBlankString(35).describe(
        'Name of the schedule the policy uses, for example always.'
      ),
      action: z
        .enum(['deny', 'accept'])
        .optional()
        .describe('What the policy does with matching traffic. Defaults to deny.'),
      status: z
        .enum(['enable', 'disable'])
        .optional()
        .describe('Whether the policy is active. Defaults to the unit default, which is enable.'),
      logtraffic: z
        .enum(['all', 'utm', 'disable'])
        .optional()
        .describe('How much traffic logging the policy produces.'),
      comments: z.string().max(1023).optional().describe('Comment stored on the policy.'),
      policyid: z
        .int()
        .min(1)
        .max(MAX_POLICY_ID)
        .optional()
        .describe('Policy id to use. Leave it out to let the unit assign one.'),
      vdom: vdomField(),
    })
    .strict()
);
export type CreateFirewallPolicyInput = z.infer<typeof CreateFirewallPolicyInputSchema>;

export const UpdateFirewallPolicyInputSchema = lazySchema(() =>
  z
    .object({
      policyid: policyIdField('Id of the policy to change.'),
      srcaddr: z
        .array(nonBlankString(MAX_REFERENCE_NAME))
        .min(1)
        .max(50)
        .optional()
        .describe(
          'New source address objects or groups. Sending this REPLACES the whole source list on the policy, so read the policy first and send the full list.'
        ),
      dstaddr: z
        .array(nonBlankString(MAX_REFERENCE_NAME))
        .min(1)
        .max(50)
        .optional()
        .describe(
          'New destination address objects or groups. Sending this REPLACES the whole destination list on the policy.'
        ),
      status: z.enum(['enable', 'disable']).optional().describe('Whether the policy is active.'),
      comments: z.string().max(1023).optional().describe('Comment stored on the policy.'),
      vdom: vdomField(),
    })
    .strict()
    .refine(
      (value) =>
        value.srcaddr !== undefined ||
        value.dstaddr !== undefined ||
        value.status !== undefined ||
        value.comments !== undefined,
      { message: 'Give at least one field to change: srcaddr, dstaddr, status or comments' }
    )
);
export type UpdateFirewallPolicyInput = z.infer<typeof UpdateFirewallPolicyInputSchema>;

export const MoveFirewallPolicyInputSchema = lazySchema(() =>
  z
    .object({
      policyid: policyIdField('Id of the policy to move.'),
      before: z
        .int()
        .min(1)
        .max(MAX_POLICY_ID)
        .optional()
        .describe(
          'Place the policy immediately before this policy id. Give either before or after.'
        ),
      after: z
        .int()
        .min(1)
        .max(MAX_POLICY_ID)
        .optional()
        .describe(
          'Place the policy immediately after this policy id. Give either before or after.'
        ),
      vdom: vdomField(),
    })
    .strict()
    .refine((value) => (value.before === undefined) !== (value.after === undefined), {
      message: 'Give exactly one of before or after',
    })
);
export type MoveFirewallPolicyInput = z.infer<typeof MoveFirewallPolicyInputSchema>;

export const DeleteFirewallPolicyInputSchema = lazySchema(() =>
  z
    .object({
      policyid: policyIdField('Id of the policy to delete.'),
      vdom: vdomField(),
    })
    .strict()
);
export type DeleteFirewallPolicyInput = z.infer<typeof DeleteFirewallPolicyInputSchema>;
