/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, defined, objectOrEmpty, vendorError } from './client';
import { VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { ListScimUsersInput, UpdateScimGroupMembershipInput } from './types';
import { ListScimUsersInputSchema, UpdateScimGroupMembershipInputSchema } from './types';

const SCIM_GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';

const NOT_CONFIRMED =
  'Netskope accepted the change, but the group does not show it yet; a concurrent change to the group or a delay can cause this. Run the action again to check; it returns alreadyMember or notMember once the group shows the change.';

/** The user ids in a SCIM group's members. */
const memberIdsOf = (data: unknown): string[] => {
  const members = objectOrEmpty(data).members;
  return (Array.isArray(members) ? members : [])
    .map((member) => objectOrEmpty(member).value)
    .filter((value): value is string => typeof value === 'string');
};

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
      // The trim runs after the platform has read the whole answer, so it cannot keep a large
      // answer under the platform's response size limit; a filter narrows the answer at Netskope.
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
      const readGroup = () =>
        ctx.client.get(url, { params: { attributes: 'displayName,externalId,members' } });
      const { data } = await readGroup();
      const group = objectOrEmpty(data);
      if (typeof group.displayName !== 'string' || group.displayName === '') {
        throw new Error(
          `${VENDOR} updateScimGroupMembership failed: group ${input.groupId} was read without a displayName, so it is not written back`
        );
      }
      const memberIds = memberIdsOf(group);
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
      // Netskope documents no atomic or conditional group update, so the read and the replace are
      // separate requests. Reading the group again reports only a change that Netskope shows.
      const failed = `sent the change to group ${input.groupId}, but the read that confirms it failed`;
      const confirmed = await readGroup().catch((error: unknown) => {
        const built = vendorError('updateScimGroupMembership', error, failed);
        throw built !== error
          ? built
          : new Error(
              `${VENDOR} updateScimGroupMembership ${failed}: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
      });
      const after = memberIdsOf(confirmed.data);
      if (after.includes(input.userId) === (input.operation === 'add')) {
        return result(input.operation === 'add' ? 'added' : 'removed', after.length);
      }
      return { ...result('pending', after.length), message: NOT_CONFIRMED };
    },
  },
};
