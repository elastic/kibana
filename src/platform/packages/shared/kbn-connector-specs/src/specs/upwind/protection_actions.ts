/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { orgPath, vendorRequest } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import { searchPage } from './inventory_actions';
import type {
  CreateMalwareIndicatorsInput,
  ListPoliciesInput,
  SearchMalwareIndicatorsInput,
  UpdatePolicyInput,
} from './types';
import {
  CreateMalwareIndicatorsInputSchema,
  ListPoliciesInputSchema,
  SearchMalwareIndicatorsInputSchema,
  UpdatePolicyInputSchema,
} from './types';

const INDICATOR_SEARCH = '/threats/management/indicators/malware/search';
export const POLICY_SEARCH = '/threats/policies/search';

export const protectionActions: ConnectorSpec['actions'] = {
  createMalwareIndicators: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createMalwareIndicators,
    input: CreateMalwareIndicatorsInputSchema,
    handler: async (ctx, input: CreateMalwareIndicatorsInput) => {
      const { data } = await vendorRequest(ctx, {
        method: 'POST',
        path: orgPath(ctx, 'v2', '/threats/management/indicators/malware/bulk'),
        data: {
          items: input.indicators.map(({ hash, action, reason }) => ({
            hash,
            hash_type: 'sha1',
            action,
            ...(reason !== undefined ? { reason } : {}),
          })),
        },
      });
      return data;
    },
  },

  searchMalwareIndicators: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchMalwareIndicators,
    input: SearchMalwareIndicatorsInputSchema,
    handler: async (ctx, input: SearchMalwareIndicatorsInput) =>
      searchPage(ctx, INDICATOR_SEARCH, input),
  },

  listPolicies: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listPolicies,
    input: ListPoliciesInputSchema,
    handler: async (ctx, input: ListPoliciesInput) => searchPage(ctx, POLICY_SEARCH, input),
  },

  updatePolicy: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updatePolicy,
    input: UpdatePolicyInputSchema,
    handler: async (ctx, input: UpdatePolicyInput) => {
      const { data } = await vendorRequest(ctx, {
        method: 'PATCH',
        path: orgPath(ctx, 'v2', '/threats/policies/bulk'),
        // Only the toggle is sent: no other policy field changes.
        data: { policies: [{ id: input.policyId, is_enabled: input.isEnabled }] },
      });
      return data;
    },
  },
};
