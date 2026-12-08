/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { fmcRequest, idSegment, withoutLinks } from './client';
import { DEFAULT_DNS_RESOLUTION, NETWORK_OBJECT_TYPES } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AddToNetworkGroupInput,
  CreateNetworkObjectInput,
  GetNetworkGroupInput,
  GetNetworkObjectInput,
  RemoveFromNetworkGroupInput,
} from './types';
import {
  AddToNetworkGroupInputSchema,
  CreateNetworkObjectInputSchema,
  GetNetworkGroupInputSchema,
  GetNetworkObjectInputSchema,
  RemoveFromNetworkGroupInputSchema,
  literalType,
} from './types';

const groupPath = (groupId: string) => `/object/networkgroups/${idSegment(groupId)}`;

/**
 * Adds or removes one member with PUT ?action=add|remove: FMC changes only the members in the
 * body, so the rest of the group is never read or written back.
 */
const changeMember = async (
  ctx: ActionContext,
  action: string,
  change: 'add' | 'remove',
  input: AddToNetworkGroupInput | RemoveFromNetworkGroupInput
) => {
  const { groupId, objectId, objectType, literalValue, domainUUID } = input;
  const member =
    objectId !== undefined
      ? { objects: [{ id: objectId, type: objectType }] }
      : {
          literals: [{ type: literalType(String(literalValue)), value: literalValue }],
        };
  const data = await fmcRequest(ctx, {
    action,
    method: 'PUT',
    path: groupPath(groupId),
    params: { action: change },
    domainUUID,
    data: { id: groupId, type: 'NetworkGroup', ...member },
  });
  return withoutLinks(data);
};

export const objectActions: ConnectorSpec['actions'] = {
  getNetworkObject: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getNetworkObject,
    input: GetNetworkObjectInputSchema,
    handler: async (ctx, input: GetNetworkObjectInput) => {
      const { collection } = NETWORK_OBJECT_TYPES[input.objectType];
      const data = await fmcRequest(ctx, {
        action: 'getNetworkObject',
        method: 'GET',
        path: `/object/${collection}/${idSegment(input.objectId)}`,
        domainUUID: input.domainUUID,
      });
      return withoutLinks(data);
    },
  },

  getNetworkGroup: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getNetworkGroup,
    input: GetNetworkGroupInputSchema,
    handler: async (ctx, input: GetNetworkGroupInput) => {
      const data = await fmcRequest(ctx, {
        action: 'getNetworkGroup',
        method: 'GET',
        path: groupPath(input.groupId),
        domainUUID: input.domainUUID,
      });
      return withoutLinks(data);
    },
  },

  createNetworkObject: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createNetworkObject,
    input: CreateNetworkObjectInputSchema,
    handler: async (ctx, input: CreateNetworkObjectInput) => {
      const { collection, type } = NETWORK_OBJECT_TYPES[input.objectType];
      const body = {
        type,
        name: input.name,
        value: input.value,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.objectType === 'fqdn'
          ? { dnsResolution: input.dnsResolution ?? DEFAULT_DNS_RESOLUTION }
          : {}),
        ...(input.overridable !== undefined ? { overridable: input.overridable } : {}),
      };
      const data = await fmcRequest(ctx, {
        action: 'createNetworkObject',
        method: 'POST',
        path: `/object/${collection}`,
        domainUUID: input.domainUUID,
        data: body,
      });
      return withoutLinks(data);
    },
  },

  addToNetworkGroup: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.addToNetworkGroup,
    input: AddToNetworkGroupInputSchema,
    handler: async (ctx, input: AddToNetworkGroupInput) =>
      changeMember(ctx, 'addToNetworkGroup', 'add', input),
  },

  removeFromNetworkGroup: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.removeFromNetworkGroup,
    input: RemoveFromNetworkGroupInputSchema,
    handler: async (ctx, input: RemoveFromNetworkGroupInput) =>
      changeMember(ctx, 'removeFromNetworkGroup', 'remove', input),
  },
};
