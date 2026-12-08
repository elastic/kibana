/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, defined, vendorError } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { ListScimUsersInput, UpdateScimGroupMembershipInput } from './types';
import { ListScimUsersInputSchema, UpdateScimGroupMembershipInputSchema } from './types';

const SCIM_PATCH_OP = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';

export const scimActions: ConnectorSpec['actions'] = {
  listScimUsers: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listScimUsers,
    input: ListScimUsersInputSchema,
    handler: async (ctx, input: ListScimUsersInput) => {
      // Netskope applies count only together with startIndex, so startIndex is always sent.
      const { data } = await ctx.client
        .get(apiUrl(ctx, '/api/v2/scim/Users'), {
          params: defined({
            filter: input.filter,
            startIndex: input.startIndex ?? 1,
            count: input.count,
          }),
        })
        .catch(vendorError('listScimUsers'));
      return data;
    },
  },

  updateScimGroupMembership: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateScimGroupMembership,
    input: UpdateScimGroupMembershipInputSchema,
    handler: async (ctx, input: UpdateScimGroupMembershipInput) => {
      // One SCIM PatchOp on the group's members; Netskope answers 204 and treats a repeat as a success.
      await ctx.client
        .patch(
          apiUrl(ctx, `/api/v2/scim/Groups/${encodeURIComponent(input.groupId)}`),
          {
            schemas: [SCIM_PATCH_OP],
            Operations: [
              { op: input.operation, path: 'members', value: [{ value: input.userId }] },
            ],
          },
          { headers: { 'Content-Type': 'application/scim+json;charset=utf-8' } }
        )
        .catch(vendorError('updateScimGroupMembership'));
      return {
        groupId: input.groupId,
        userId: input.userId,
        operation: input.operation,
        ok: true,
      };
    },
  },
};
