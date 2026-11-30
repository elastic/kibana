/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { embedded, pingRequest, stringOrNull, userPath } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import { readPage } from './list_page';
import type { GetUserGroupsInput, GroupMembershipInput } from './types';
import { GetUserGroupsInputSchema, GroupMembershipInputSchema } from './types';

type JsonObject = Record<string, unknown>;

/** One membership: the group id and name, DIRECT or INDIRECT, and whether the group is external. */
const toMembership = (membership: JsonObject) => {
  const group = (membership._embedded as { group?: JsonObject } | undefined)?.group ?? {};
  return {
    id: stringOrNull(membership.id),
    name: stringOrNull(membership.name) ?? stringOrNull(group.name),
    type: stringOrNull(membership.type),
    isExternal:
      typeof membership.isExternal === 'boolean'
        ? membership.isExternal
        : typeof group.isExternal === 'boolean'
        ? group.isExternal
        : null,
  };
};

export const groupActions: ConnectorSpec['actions'] = {
  getUserGroups: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getUserGroups,
    input: GetUserGroupsInputSchema,
    handler: async (ctx, input: GetUserGroupsInput) => {
      const page = await readPage(ctx, {
        action: 'getUserGroups',
        path: `${userPath(ctx, input.userId)}/memberOfGroups`,
        params: { expand: 'group', limit: input.limit },
        nextLink: input.nextLink,
        notFound: `user ${input.userId}`,
      });
      return {
        userId: input.userId,
        next: page.next,
        count: page.count,
        size: page.size,
        groups: embedded(page.data, 'groupMemberships').map(toMembership),
      };
    },
  },

  addUserToGroup: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addUserToGroup,
    input: GroupMembershipInputSchema,
    handler: async (ctx, input: GroupMembershipInput) => {
      const { data } = await pingRequest<JsonObject>(ctx, {
        action: 'addUserToGroup',
        method: 'POST',
        path: `${userPath(ctx, input.userId)}/memberOfGroups`,
        data: { id: input.groupId },
        mutating: true,
        notFound: `user ${input.userId} or group ${input.groupId}`,
      });
      const membership = toMembership(data && typeof data === 'object' ? data : {});
      return {
        userId: input.userId,
        id: membership.id ?? input.groupId,
        name: membership.name,
        type: membership.type,
      };
    },
  },

  removeUserFromGroup: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.removeUserFromGroup,
    input: GroupMembershipInputSchema,
    handler: async (ctx, input: GroupMembershipInput) => {
      // PingOne answers 204 with no body; any other answer is its error, returned unchanged.
      await pingRequest(ctx, {
        action: 'removeUserFromGroup',
        method: 'DELETE',
        path: `${userPath(ctx, input.userId)}/memberOfGroups/${encodeURIComponent(input.groupId)}`,
        mutating: true,
        notFound: `user ${input.userId} or group ${input.groupId}`,
      });
      return { userId: input.userId, groupId: input.groupId, removed: true };
    },
  },
};
