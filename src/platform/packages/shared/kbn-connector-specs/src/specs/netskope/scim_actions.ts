/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, defined, objectOrEmpty } from './client';
import { VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { ListScimUsersInput, UpdateScimGroupMembershipInput } from './types';
import { ListScimUsersInputSchema, UpdateScimGroupMembershipInputSchema } from './types';

const SCIM_GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';

export const scimActions: ConnectorSpec['actions'] = {
  listScimUsers: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listScimUsers,
    input: ListScimUsersInputSchema,
    handler: async (ctx, input: ListScimUsersInput) => {
      const { data } = await ctx.client.get(apiUrl(ctx, '/api/v2/scim/Users'), {
        params: defined({
          filter: input.filter,
          startIndex: input.startIndex,
          count: input.count,
        }),
      });
      // Netskope can ignore count and return every user, so the connector keeps the first count.
      const body = objectOrEmpty(data);
      const resources = body.Resources;
      if (
        input.count === undefined ||
        !Array.isArray(resources) ||
        resources.length <= input.count
      ) {
        return data;
      }
      return { ...body, Resources: resources.slice(0, input.count), itemsPerPage: input.count };
    },
  },

  updateScimGroupMembership: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateScimGroupMembership,
    input: UpdateScimGroupMembershipInputSchema,
    handler: async (ctx, input: UpdateScimGroupMembershipInput) => {
      const url = apiUrl(ctx, `/api/v2/scim/Groups/${encodeURIComponent(input.groupId)}`);
      // PUT replaces the whole group, and Netskope returns members only when asked for them.
      const { data } = await ctx.client.get(url, {
        params: { attributes: 'displayName,externalId,members' },
      });
      const group = objectOrEmpty(data);
      if (typeof group.displayName !== 'string' || group.displayName === '') {
        throw new Error(
          `${VENDOR} updateScimGroupMembership failed: group ${input.groupId} was read without a displayName, so it is not written back`
        );
      }
      const memberIds = (Array.isArray(group.members) ? group.members : [])
        .map((member) => objectOrEmpty(member).value)
        .filter((value): value is string => typeof value === 'string');
      const isMember = memberIds.includes(input.userId);
      const result = (outcome: string, memberCount: number) => ({
        groupId: input.groupId,
        userId: input.userId,
        operation: input.operation,
        outcome,
        memberCount,
      });
      if (input.operation === 'add' && isMember) return result('alreadyMember', memberIds.length);
      if (input.operation === 'remove' && !isMember) return result('notMember', memberIds.length);

      const members =
        input.operation === 'add'
          ? [...memberIds, input.userId]
          : memberIds.filter((id) => id !== input.userId);
      await ctx.client.put(url, {
        schemas: [SCIM_GROUP_SCHEMA],
        displayName: group.displayName,
        ...(typeof group.externalId === 'string' ? { externalId: group.externalId } : {}),
        members: members.map((value) => ({ value })),
      });
      return result(input.operation === 'add' ? 'added' : 'removed', members.length);
    },
  },
};
