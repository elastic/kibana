/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { encodeSegment, ersRequest, isIseRefusal, type SearchResultBody } from './client';
import {
  ApplyAncPolicyInputSchema,
  ClearAncPolicyInputSchema,
  GetAncEndpointInputSchema,
  GetAncPolicyInputSchema,
  ListAncEndpointsInputSchema,
  ListAncPoliciesInputSchema,
  type ApplyAncPolicyInput,
  type ClearAncPolicyInput,
  type GetAncEndpointInput,
  type GetAncPolicyInput,
  type ListAncEndpointsInput,
  type ListAncPoliciesInput,
} from './types';

interface AncTarget {
  type: 'macAddress' | 'ipAddress';
  value: string;
}

const ancTarget = (input: { macAddress?: string; ipAddress?: string }): AncTarget =>
  input.macAddress === undefined
    ? { type: 'ipAddress', value: input.ipAddress as string }
    : { type: 'macAddress', value: input.macAddress };

/**
 * The body both ANC operations take. ISE reads the endpoint and the policy from a list of
 * name/value pairs; an address is passed through as given, because ISE resolves an IP address
 * to the endpoint's MAC address itself.
 */
const ancBody = (target: AncTarget, policyName: string) => ({
  OperationAdditionalData: {
    additionalData: [
      { name: target.type, value: target.value },
      { name: 'policyName', value: policyName },
    ],
  },
});

/**
 * ISE refuses a repeat call instead of answering it: live, a second apply on a quarantined
 * endpoint answered 409 "mac address is already associated with this policy" and a second clear
 * answered 500 "mac address is not associated with a policy". Only these exact answers mean the
 * endpoint is already in the state asked for; every other refusal, such as the 500 for an unknown
 * policy or a missing session, stays an error.
 */
const ALREADY_APPLIED = 'mac address is already associated with this policy';
const ALREADY_CLEARED = 'mac address is not associated with a policy';

export const ancActions: ConnectorSpec['actions'] = {
  // Quarantines a device, so it is not available to an agent on its own.
  applyAncPolicy: {
    isTool: false,
    scope: 'write',
    description:
      'Apply an ANC policy to an endpoint, named by its MAC or IP address, to quarantine it or bounce its port. The policy must already exist on the node; list the policies with listAncPolicies. Returns the address and the policy that were sent, with alreadyApplied true when the endpoint already carried this policy: a repeat call succeeds rather than failing. Read the result back with listAncEndpoints and getAncEndpoint.',
    input: ApplyAncPolicyInputSchema,
    handler: async (ctx, input: ApplyAncPolicyInput) => {
      const target = ancTarget(input);
      let alreadyApplied = false;
      // Success is HTTP 204 with an empty body, so the result is built from the request.
      try {
        await ersRequest(ctx, {
          action: 'applyAncPolicy',
          method: 'PUT',
          path: '/ancendpoint/apply',
          data: ancBody(target, input.policyName),
        });
      } catch (error) {
        if (!isIseRefusal(error, 409, ALREADY_APPLIED)) throw error;
        alreadyApplied = true;
      }
      return { applied: true, alreadyApplied, target, policyName: input.policyName };
    },
  },

  // Releases a device from quarantine; left to a person or a workflow, not an agent.
  clearAncPolicy: {
    isTool: false,
    scope: 'destroy',
    description:
      'Release an endpoint, named by its MAC or IP address, from quarantine. ISE removes whatever ANC policy the endpoint carries and does not check that policyName matches it, so to release only a quarantine you applied, read the endpoint with getAncEndpoint first. Returns the address and the policy name that were sent, with alreadyCleared true when the endpoint carried no policy, so a repeat call succeeds. Read the result back with listAncEndpoints.',
    input: ClearAncPolicyInputSchema,
    handler: async (ctx, input: ClearAncPolicyInput) => {
      const target = ancTarget(input);
      let alreadyCleared = false;
      try {
        await ersRequest(ctx, {
          action: 'clearAncPolicy',
          method: 'PUT',
          path: '/ancendpoint/clear',
          data: ancBody(target, input.policyName),
        });
      } catch (error) {
        if (!isIseRefusal(error, 500, ALREADY_CLEARED)) throw error;
        alreadyCleared = true;
      }
      return { cleared: true, alreadyCleared, target, policyName: input.policyName };
    },
  },

  listAncEndpoints: {
    isTool: true,
    scope: 'read',
    description:
      'List the endpoints that currently carry an ANC policy, one page per call. Each record holds only an identifier and a link; pass the identifier to getAncEndpoint for the MAC address and the policy name. An empty list means nothing is quarantined.',
    input: ListAncEndpointsInputSchema,
    handler: async (ctx, input: ListAncEndpointsInput) =>
      ersRequest<SearchResultBody>(ctx, {
        action: 'listAncEndpoints',
        method: 'GET',
        path: '/ancendpoint',
        params: { size: input.size, page: input.page },
      }),
  },

  getAncEndpoint: {
    isTool: true,
    scope: 'read',
    description:
      'Get one quarantined endpoint record by its identifier, from listAncEndpoints. Returns the endpoint MAC address and the ANC policy applied to it, which the list itself does not carry.',
    input: GetAncEndpointInputSchema,
    handler: async (ctx, input: GetAncEndpointInput) =>
      ersRequest(ctx, {
        action: 'getAncEndpoint',
        method: 'GET',
        path: `/ancendpoint/${input.id}`,
      }),
  },

  listAncPolicies: {
    isTool: true,
    scope: 'read',
    description:
      'List the ANC policies defined on the node, one page per call, with the identifier, the name and a link of each. Use it to pick the policy name that applyAncPolicy and clearAncPolicy take.',
    input: ListAncPoliciesInputSchema,
    handler: async (ctx, input: ListAncPoliciesInput) =>
      ersRequest<SearchResultBody>(ctx, {
        action: 'listAncPolicies',
        method: 'GET',
        path: '/ancpolicy',
        params: { size: input.size, page: input.page },
      }),
  },

  getAncPolicy: {
    isTool: true,
    scope: 'read',
    description:
      'Get one ANC policy by name and see what it does: QUARANTINE, PORTBOUNCE or SHUTDOWN. Use it before applying a policy to confirm the effect it will have on the endpoint.',
    input: GetAncPolicyInputSchema,
    handler: async (ctx, input: GetAncPolicyInput) =>
      ersRequest(ctx, {
        action: 'getAncPolicy',
        method: 'GET',
        path: `/ancpolicy/name/${encodeSegment(input.name, 'ANC policy name')}`,
      }),
  },
};
