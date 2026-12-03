/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { ersRequest, filterParam, pageParams, type SearchResultBody } from './client';
import {
  GetEndpointInputSchema,
  ListEndpointGroupsInputSchema,
  ListEndpointsInputSchema,
  ListIseNodesInputSchema,
  ListNetworkDevicesInputSchema,
  UpdateEndpointGroupInputSchema,
  UpdateEndpointInputSchema,
  type GetEndpointInput,
  type ListEndpointGroupsInput,
  type ListEndpointsInput,
  type ListIseNodesInput,
  type ListNetworkDevicesInput,
  type UpdateEndpointGroupInput,
  type UpdateEndpointInput,
} from './types';

/** A list page with the filter, when all three filter inputs were given. */
const listParams = (input: {
  size: number;
  page: number;
  filterField?: string;
  filterOperator?: string;
  filterValue?: string;
}) => ({ ...pageParams(input), ...filterParam(input) });

/** What a partial update answers with, next to the fields ISE reports it changed. */
const updated = (id: string, body: unknown, extra: Record<string, unknown> = {}) => ({
  updated: true,
  id,
  ...extra,
  ...(body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {}),
});

export const endpointActions: ConnectorSpec['actions'] = {
  getEndpoint: {
    isTool: true,
    scope: 'read',
    description:
      'Get one registered endpoint by its identifier or by its MAC address, with its name, description, endpoint group, profile and custom attributes. Give either id or macAddress; each is read directly, so no lookup call is needed.',
    input: GetEndpointInputSchema,
    handler: async (ctx, input: GetEndpointInput) =>
      ersRequest(ctx, {
        action: 'getEndpoint',
        method: 'GET',
        // The MAC address is hex and colons only, so it is one safe path segment as given;
        // ISE matches the by-name route on the literal address.
        path:
          input.id === undefined ? `/endpoint/name/${input.macAddress}` : `/endpoint/${input.id}`,
      }),
  },

  listEndpoints: {
    isTool: true,
    scope: 'read',
    description:
      'List the endpoints registered on the node, one page per call, optionally filtered on an attribute such as mac or name. Each record holds an identifier, a name and a link; getEndpoint returns the full record.',
    input: ListEndpointsInputSchema,
    handler: async (ctx, input: ListEndpointsInput) =>
      ersRequest<SearchResultBody>(ctx, {
        action: 'listEndpoints',
        method: 'GET',
        path: '/endpoint',
        params: listParams(input),
      }),
  },

  listEndpointGroups: {
    isTool: true,
    scope: 'read',
    description:
      'List the endpoint groups defined on the node, one page per call, optionally filtered by name. Use it to find the group identifier that updateEndpointGroup takes.',
    input: ListEndpointGroupsInputSchema,
    handler: async (ctx, input: ListEndpointGroupsInput) =>
      ersRequest<SearchResultBody>(ctx, {
        action: 'listEndpointGroups',
        method: 'GET',
        path: '/endpointgroup',
        params: listParams(input),
      }),
  },

  listNetworkDevices: {
    isTool: true,
    scope: 'read',
    description:
      'List the network access devices ISE knows about, such as switches and wireless controllers, one page per call, optionally filtered by name. Use it to put a session in context: which device an endpoint connected through.',
    input: ListNetworkDevicesInputSchema,
    handler: async (ctx, input: ListNetworkDevicesInput) =>
      ersRequest<SearchResultBody>(ctx, {
        action: 'listNetworkDevices',
        method: 'GET',
        path: '/networkdevice',
        params: listParams(input),
      }),
  },

  listIseNodes: {
    isTool: true,
    scope: 'read',
    description:
      'List the nodes of the ISE deployment. ISE answers with every node in one list and ignores size and page. Use it to find the policy service node name that terminateSession and reauthenticateEndpoint take.',
    input: ListIseNodesInputSchema,
    handler: async (ctx, input: ListIseNodesInput) =>
      ersRequest<SearchResultBody>(ctx, {
        action: 'listIseNodes',
        method: 'GET',
        path: '/node',
        params: pageParams(input),
      }),
  },

  // Overwrites fields on a stored record, so it is not available to an agent on its own.
  updateEndpoint: {
    isTool: false,
    scope: 'destroy',
    description:
      'Change the description or the custom attributes of a registered endpoint, for example to mark a device as investigated. Only the fields given are sent; the rest of the record is left as it is. Read the result back with getEndpoint.',
    input: UpdateEndpointInputSchema,
    handler: async (ctx, input: UpdateEndpointInput) => {
      const body = await ersRequest(ctx, {
        action: 'updateEndpoint',
        method: 'PATCH',
        path: `/endpoint/${input.id}`,
        data: {
          ERSEndPoint: {
            ...(input.description === undefined ? {} : { description: input.description }),
            ...(input.customAttributes === undefined
              ? {}
              : { customAttributes: { customAttributes: input.customAttributes } }),
          },
        },
      });
      return updated(input.id, body);
    },
  },

  // Moves a device into another access policy, so it is not available to an agent on its own.
  updateEndpointGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Move a registered endpoint into another endpoint group, which changes the access policy that applies to it. Set staticGroupAssignment to true to keep it there even when profiling would move it out. Read the result back with getEndpoint.',
    input: UpdateEndpointGroupInputSchema,
    handler: async (ctx, input: UpdateEndpointGroupInput) => {
      const body = await ersRequest(ctx, {
        action: 'updateEndpointGroup',
        method: 'PATCH',
        path: `/endpoint/${input.id}`,
        data: {
          ERSEndPoint: {
            groupId: input.groupId,
            ...(input.staticGroupAssignment === undefined
              ? {}
              : { staticGroupAssignment: input.staticGroupAssignment }),
          },
        },
      });
      return updated(input.id, body, { groupId: input.groupId });
    },
  },
};
