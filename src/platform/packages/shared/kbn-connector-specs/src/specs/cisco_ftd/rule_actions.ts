/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { ftdRequest } from './client';
import {
  CreateAccessRuleInputSchema,
  DeleteAccessRuleInputSchema,
  DeployInputSchema,
} from './types';
import type { CreateAccessRuleInput, DeleteAccessRuleInput } from './types';

export const ruleActions: ConnectorSpec['actions'] = {
  createAccessRule: {
    isTool: false,
    scope: 'write',
    description:
      'Create a PERMIT, TRUST or DENY access rule in an access policy from network object or group references. at 0 puts it first; without at it goes last. Staged until a deployment. Returns the rule (id, name, ruleId, version).',
    input: CreateAccessRuleInputSchema,
    handler: async (ctx, input: CreateAccessRuleInput) => {
      const rule = await ftdRequest<Record<string, unknown>>(ctx, {
        method: 'POST',
        path: `/policy/accesspolicies/${encodeURIComponent(input.parentId)}/accessrules`,
        params: { at: input.at },
        data: {
          name: input.name,
          ruleAction: input.ruleAction,
          ...(input.sourceNetworks ? { sourceNetworks: input.sourceNetworks } : {}),
          ...(input.destinationNetworks ? { destinationNetworks: input.destinationNetworks } : {}),
          ...(input.eventLogAction ? { eventLogAction: input.eventLogAction } : {}),
          type: 'accessrule',
        },
      });
      return { ...rule, deployRequired: true };
    },
  },

  deleteAccessRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete an access rule by access policy id and rule id. Staged until a deployment; deleting a DENY rule lets that traffic through once deployed. An unknown id fails.',
    input: DeleteAccessRuleInputSchema,
    handler: async (ctx, input: DeleteAccessRuleInput) => {
      await ftdRequest(ctx, {
        method: 'DELETE',
        path: `/policy/accesspolicies/${encodeURIComponent(
          input.parentId
        )}/accessrules/${encodeURIComponent(input.ruleId)}`,
      });
      return { deleted: true, id: input.ruleId, deployRequired: true };
    },
  },

  deploy: {
    isTool: false,
    scope: 'destroy',
    description:
      'Deploy ALL pending changes on the device (from every administrator and every earlier call), making them active. Returns the deployment job (id, state) at once; poll getDeploymentStatus until the state is final.',
    input: DeployInputSchema,
    handler: async (ctx) =>
      // The device refuses a deploy request without a JSON body (HTTP 415).
      ftdRequest(ctx, { method: 'POST', path: '/operational/deploy', data: {} }),
  },
};
