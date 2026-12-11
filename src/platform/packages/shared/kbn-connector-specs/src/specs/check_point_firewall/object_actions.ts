/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import type { JsonObject } from './client';
import { compact, runCommand } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AddNetworkInput,
  BlockIpInput,
  DeleteHostInput,
  ShowObjectInput,
  UnblockIpInput,
  UpdateGroupMembersInput,
} from './types';
import {
  AddNetworkInputSchema,
  BlockIpInputSchema,
  DeleteHostInputSchema,
  ShowObjectInputSchema,
  UnblockIpInputSchema,
  UpdateGroupMembersInputSchema,
} from './types';

/**
 * Name blockIp and unblockIp use when hostName is omitted: block_ plus the address, with every
 * character other than letters, digits, '.', '-' and '_' replaced by '_'.
 */
export const defaultObjectName = (ip: string): string =>
  `block_${ip.replace(/[^A-Za-z0-9._-]/g, '_')}`;

const showBody = (input: ShowObjectInput) => ({
  ...compact({ name: input.name, uid: input.uid }),
  'details-level': input.detailsLevel,
});

export const objectActions: ConnectorSpec['actions'] = {
  blockIp: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.blockIp,
    input: BlockIpInputSchema,
    handler: async (ctx, input: BlockIpInput) => {
      const objectName = input.hostName ?? defaultObjectName(input.ip);
      // One request creates the object as a member of the block group. No set-if-exists: with
      // groups it would replace the group list of an existing object of the same name.
      let object: JsonObject;
      if (input.ip.includes('/')) {
        // The schema accepts only a valid CIDR here; the server checks the subnet itself.
        const [subnet, prefix] = input.ip.split('/');
        object = await runCommand(ctx, 'blockIp', 'add-network', {
          name: objectName,
          subnet,
          'mask-length': Number(prefix),
          groups: [input.groupName],
        });
      } else {
        object = await runCommand(ctx, 'blockIp', 'add-host', {
          name: objectName,
          'ip-address': input.ip,
          groups: [input.groupName],
        });
      }
      const groups = Array.isArray(object?.groups) ? (object.groups as JsonObject[]) : [];
      const group =
        groups.find((g) => g?.name === input.groupName || g?.uid === input.groupName) ?? null;
      return { object, group };
    },
  },

  unblockIp: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.unblockIp,
    input: UnblockIpInputSchema,
    handler: async (ctx, input: UnblockIpInput) =>
      runCommand(ctx, 'unblockIp', 'set-group', {
        name: input.groupName,
        members: { remove: [input.hostName ?? defaultObjectName(input.ip)] },
      }),
  },

  updateGroupMembers: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateGroupMembers,
    input: UpdateGroupMembersInputSchema,
    handler: async (ctx, input: UpdateGroupMembersInput) =>
      runCommand(ctx, 'updateGroupMembers', 'set-group', {
        name: input.name,
        members: compact({
          add: input.addMembers?.length ? input.addMembers : undefined,
          remove: input.removeMembers?.length ? input.removeMembers : undefined,
        }),
      }),
  },

  addNetwork: {
    isTool: false,
    // setIfExists true updates an existing object of the same name.
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.addNetwork,
    input: AddNetworkInputSchema,
    handler: async (ctx, input: AddNetworkInput) =>
      runCommand(
        ctx,
        'addNetwork',
        'add-network',
        compact({
          name: input.name,
          subnet: input.subnet,
          'mask-length': input.maskLength,
          'subnet-mask': input.subnetMask,
          'set-if-exists': input.setIfExists,
          comments: input.comments,
        })
      ),
  },

  deleteHost: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteHost,
    input: DeleteHostInputSchema,
    handler: async (ctx, input: DeleteHostInput) =>
      runCommand(ctx, 'deleteHost', 'delete-host', compact({ name: input.name, uid: input.uid })),
  },

  showGroup: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.showGroup,
    input: ShowObjectInputSchema,
    handler: async (ctx, input: ShowObjectInput) =>
      runCommand(ctx, 'showGroup', 'show-group', showBody(input)),
  },

  showHost: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.showHost,
    input: ShowObjectInputSchema,
    handler: async (ctx, input: ShowObjectInput) =>
      runCommand(ctx, 'showHost', 'show-host', showBody(input)),
  },

  showNetwork: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.showNetwork,
    input: ShowObjectInputSchema,
    handler: async (ctx, input: ShowObjectInput) =>
      runCommand(ctx, 'showNetwork', 'show-network', showBody(input)),
  },
};
