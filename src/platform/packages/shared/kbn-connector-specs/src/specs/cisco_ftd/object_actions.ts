/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { ftdRequest } from './client';
import {
  AddToNetworkGroupInputSchema,
  CreateNetworkGroupInputSchema,
  CreateNetworkObjectInputSchema,
  DeleteNetworkGroupInputSchema,
  DeleteNetworkObjectInputSchema,
  RemoveFromNetworkGroupInputSchema,
} from './types';
import type {
  AddToNetworkGroupInput,
  CreateNetworkGroupInput,
  CreateNetworkObjectInput,
  DeleteNetworkGroupInput,
  DeleteNetworkObjectInput,
  RemoveFromNetworkGroupInput,
} from './types';

interface MemberReference {
  id: string;
  type?: string;
  name?: string;
}

interface NetworkGroup {
  id: string;
  name?: string;
  version?: string;
  objects: MemberReference[];
  [key: string]: unknown;
}

const groupPath = (groupId: string) => `/object/networkgroups/${encodeURIComponent(groupId)}`;

/** Reads the group, then writes it back whole with the new members and the version just read. */
const updateMembers = async (
  ctx: ActionContext,
  groupId: string,
  change: (members: MemberReference[]) => MemberReference[] | undefined
) => {
  const group = await ftdRequest<NetworkGroup>(ctx, { method: 'GET', path: groupPath(groupId) });
  const members = group.objects;
  const next = change(members);
  if (!next) {
    return {
      id: group.id,
      name: group.name,
      version: group.version,
      objects: members,
      unchanged: true,
      deployRequired: false,
    };
  }
  const updated = await ftdRequest<NetworkGroup>(ctx, {
    method: 'PUT',
    path: groupPath(groupId),
    data: { ...group, objects: next },
  });
  return {
    id: updated.id,
    name: updated.name,
    version: updated.version,
    objects: updated.objects,
    unchanged: false,
    deployRequired: true,
  };
};

export const objectActions: ConnectorSpec['actions'] = {
  createNetworkObject: {
    isTool: true,
    scope: 'write',
    description:
      'Create a network object (HOST address, NETWORK CIDR, RANGE a-b or FQDN) that rules and groups can reference. Staged until a deployment. A name the device already has is refused. Returns the object (id, name, version).',
    input: CreateNetworkObjectInputSchema,
    handler: async (ctx, input: CreateNetworkObjectInput) => {
      const object = await ftdRequest<Record<string, unknown>>(ctx, {
        method: 'POST',
        path: '/object/networks',
        data: {
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : {}),
          subType: input.subType,
          value: input.value,
          ...(input.dnsResolution ? { dnsResolution: input.dnsResolution } : {}),
          type: 'networkobject',
        },
      });
      return { ...object, deployRequired: true };
    },
  },

  deleteNetworkObject: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete a network object by id. Staged until a deployment. An object still used by a rule or group is refused: delete the rule or remove the member first. An unknown id fails.',
    input: DeleteNetworkObjectInputSchema,
    handler: async (ctx, input: DeleteNetworkObjectInput) => {
      await ftdRequest(ctx, {
        method: 'DELETE',
        path: `/object/networks/${encodeURIComponent(input.objectId)}`,
      });
      return { deleted: true, id: input.objectId, deployRequired: true };
    },
  },

  createNetworkGroup: {
    isTool: true,
    scope: 'write',
    description:
      'Create a network group from one or more existing network object ids. Staged until a deployment; it changes no traffic until a rule uses it. A name the device already has is refused. Returns the group (id, name, version, objects).',
    input: CreateNetworkGroupInputSchema,
    handler: async (ctx, input: CreateNetworkGroupInput) => {
      const group = await ftdRequest<Record<string, unknown>>(ctx, {
        method: 'POST',
        path: '/object/networkgroups',
        data: {
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : {}),
          objects: input.objectIds.map((id) => ({ id, type: 'networkobject' })),
          type: 'networkobjectgroup',
        },
      });
      return { ...group, deployRequired: true };
    },
  },

  deleteNetworkGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete a network group by id; its member objects are kept. Staged until a deployment. A group still used by a rule is refused. An unknown id fails.',
    input: DeleteNetworkGroupInputSchema,
    handler: async (ctx, input: DeleteNetworkGroupInput) => {
      await ftdRequest(ctx, { method: 'DELETE', path: groupPath(input.groupId) });
      return { deleted: true, id: input.groupId, deployRequired: true };
    },
  },

  addToNetworkGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Add a network object to a network group without editing any rule: reads the group and writes it back with the new member. Staged until a deployment. unchanged is true when the object is already a member.',
    input: AddToNetworkGroupInputSchema,
    handler: async (ctx, input: AddToNetworkGroupInput) =>
      updateMembers(ctx, input.groupId, (members) =>
        members.some((member) => member.id === input.objectId)
          ? undefined
          : [
              ...members,
              {
                id: input.objectId,
                type: 'networkobject',
                ...(input.objectName ? { name: input.objectName } : {}),
              },
            ]
      ),
  },

  removeFromNetworkGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove a network object from a network group without editing any rule: reads the group and writes it back without the member. Staged until a deployment. unchanged is true when the object is not a member. The device refuses to remove the last member: a group cannot be empty.',
    input: RemoveFromNetworkGroupInputSchema,
    handler: async (ctx, input: RemoveFromNetworkGroupInput) =>
      updateMembers(ctx, input.groupId, (members) =>
        members.some((member) => member.id === input.objectId)
          ? members.filter((member) => member.id !== input.objectId)
          : undefined
      ),
  },
};
