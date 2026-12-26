/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { hflRequest } from './client';
import { AgentInputSchema, GroupInputSchema, SearchEndpointsInputSchema } from './types';
import type { AgentInput, GroupInput, SearchEndpointsInput } from './types';

// The full record carries the whole policy of the endpoint, so a search asks for these only.
const SEARCH_FIELDS = [
  'id',
  'hostname',
  'domainname',
  'ipaddress',
  'external_ipaddress',
  'ostype',
  'osproducttype',
  'osversion',
  'version',
  'status',
  'firstseen',
  'lastseen',
  'isolation_state',
].join(',');

const agentPath = (agentId: string): string => `/endpoint/Agent/${encodeURIComponent(agentId)}/`;
const groupPath = (groupId: string): string => `/endpoint/Group/${encodeURIComponent(groupId)}/`;

// An answer without error does not mean that the isolation state changed, for example when the
// policy forbids isolation, so each result says how to check it.
const requestIsolationChange = async (ctx: ActionContext, path: string, nextStep: string) => {
  // Without a body, axios announces a form. An empty object is sent as JSON.
  const response = await hflRequest<Record<string, unknown>>(ctx, {
    method: 'POST',
    path,
    data: {},
  });
  return { ...response, nextStep };
};

const GROUP_NEXT_STEP =
  'Not confirmed yet. This connector cannot list the endpoints of a group: check them in HarfangLab, or read isolation_state with getEndpoint for the endpoints you know.';

export const endpointActions: ConnectorSpec['actions'] = {
  searchEndpoints: {
    isTool: true,
    scope: 'read',
    description:
      'Search endpoints by host name, IP address or threat. Returns count, next and results: for each endpoint its ID, names, IP addresses, operating system, agent version, status, first and last seen, and isolation_state. Several endpoints can match: check the host name and the IP address before you act on one. For the next page, increase offset by limit, until next is null. getEndpoint returns the full record.',
    input: SearchEndpointsInputSchema,
    handler: async (ctx, input: SearchEndpointsInput) =>
      hflRequest(ctx, {
        method: 'GET',
        path: '/endpoint/Agent/',
        params: {
          hostname: input.hostname,
          ipaddress: input.ipAddress,
          threat_id: input.threatId,
          // A fixed order, so that pages don't overlap.
          ordering: 'firstseen',
          limit: input.limit,
          offset: input.offset,
          fields: SEARCH_FIELDS,
        },
      }),
  },

  getEndpoint: {
    isTool: true,
    scope: 'read',
    description:
      'Read the full record of one endpoint, with its isolation_state, its policy and its groups.',
    input: AgentInputSchema,
    handler: async (ctx, input: AgentInput) =>
      hflRequest(ctx, { method: 'GET', path: agentPath(input.agentId) }),
  },

  isolateEndpoint: {
    isTool: false,
    scope: 'destroy',
    description:
      'Ask to isolate one endpoint from the network: once isolated, it only talks to the HarfangLab manager. An answer without error does not mean that the endpoint is isolated. requested lists the endpoint when the manager took the request, and policy_not_allowed lists it when its policy forbids isolation. The state changes at the next contact with the manager: confirm with isolation_state from getEndpoint. After a timeout or a status of 500 or more, read isolation_state too: the manager may have taken the request.',
    input: AgentInputSchema,
    handler: async (ctx, input: AgentInput) =>
      requestIsolationChange(
        ctx,
        `${agentPath(input.agentId)}isolate/`,
        'Not confirmed yet. Read isolation_state with getEndpoint. An endpoint listed in policy_not_allowed is not isolated, because its policy forbids it.'
      ),
  },

  deisolateEndpoint: {
    isTool: false,
    scope: 'destroy',
    description:
      'Ask to lift the network isolation of one endpoint. Returns the answer of the HarfangLab manager with nextStep, which says how to check the result. An answer without error does not mean that the isolation is lifted: confirm with isolation_state from getEndpoint.',
    input: AgentInputSchema,
    handler: async (ctx, input: AgentInput) =>
      requestIsolationChange(
        ctx,
        `${agentPath(input.agentId)}deisolate/`,
        'Not confirmed yet. Read isolation_state with getEndpoint.'
      ),
  },

  isolateGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Ask to isolate every endpoint of a group from the network. Returns the answer of the HarfangLab manager with nextStep, which says how to check the result. The group ID comes from groups in the result of getEndpoint. This connector cannot list the endpoints of a group: check in HarfangLab which ones it holds before the call, and which ones are isolated after it.',
    input: GroupInputSchema,
    handler: async (ctx, input: GroupInput) =>
      requestIsolationChange(ctx, `${groupPath(input.groupId)}isolation/`, GROUP_NEXT_STEP),
  },

  deisolateGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Ask to lift the network isolation of every endpoint of a group. Returns the answer of the HarfangLab manager with nextStep, which says how to check the result. The group ID comes from groups in the result of getEndpoint. This connector cannot list the endpoints of a group: check in HarfangLab which ones it holds before the call, and which ones are released after it.',
    input: GroupInputSchema,
    handler: async (ctx, input: GroupInput) =>
      requestIsolationChange(ctx, `${groupPath(input.groupId)}deisolation/`, GROUP_NEXT_STEP),
  },
};
