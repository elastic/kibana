/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, namedList, ownerParams, tcRequest } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { AssociateIndicatorToGroupInput, CreateGroupInput } from './types';
import { AssociateIndicatorToGroupInputSchema, CreateGroupInputSchema } from './types';

export const groupActions: ConnectorSpec['actions'] = {
  createGroup: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createGroup,
    input: CreateGroupInputSchema,
    handler: async (ctx, { owner, tags, ...group }: CreateGroupInput) =>
      tcRequest(ctx, 'createGroup', {
        method: 'POST',
        url: apiUrl(ctx, 'groups'),
        data: { ...group, ...(tags ? { tags: namedList(tags) } : {}) },
        params: ownerParams(owner),
      }),
  },

  associateIndicatorToGroup: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.associateIndicatorToGroup,
    input: AssociateIndicatorToGroupInputSchema,
    handler: async (ctx, input: AssociateIndicatorToGroupInput) =>
      tcRequest(ctx, 'associateIndicatorToGroup', {
        method: 'PUT',
        url: apiUrl(ctx, 'groups', input.groupId),
        data: { associatedIndicators: { data: [{ id: input.indicatorId }], mode: 'append' } },
        params: ownerParams(input.owner),
      }),
  },
};
