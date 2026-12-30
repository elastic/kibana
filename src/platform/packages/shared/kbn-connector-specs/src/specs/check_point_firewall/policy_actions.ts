/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { compact, runCommand } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  InstallPolicyInput,
  ListGatewaysInput,
  SessionInput,
  ShowTaskInput,
  VerifyPolicyInput,
} from './types';
import {
  InstallPolicyInputSchema,
  ListGatewaysInputSchema,
  SessionInputSchema,
  ShowTaskInputSchema,
  VerifyPolicyInputSchema,
} from './types';

export const policyActions: ConnectorSpec['actions'] = {
  publishSession: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.publishSession,
    input: SessionInputSchema,
    handler: async (ctx, input: SessionInput) =>
      runCommand(ctx, 'publishSession', 'publish', compact({ uid: input.uid })),
  },

  discardSession: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.discardSession,
    input: SessionInputSchema,
    handler: async (ctx, input: SessionInput) =>
      runCommand(ctx, 'discardSession', 'discard', compact({ uid: input.uid })),
  },

  installPolicy: {
    isTool: false,
    // Replaces the policy the gateways enforce.
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.installPolicy,
    input: InstallPolicyInputSchema,
    handler: async (ctx, input: InstallPolicyInput) =>
      runCommand(
        ctx,
        'installPolicy',
        'install-policy',
        compact({
          'policy-package': input.policyPackage,
          targets: input.targets,
          access: input.access,
          'threat-prevention': input.threatPrevention,
          'install-on-all-cluster-members-or-fail': input.installOnAllClusterMembersOrFail,
          'prepare-only': input.prepareOnly,
        })
      ),
  },

  verifyPolicy: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.verifyPolicy,
    input: VerifyPolicyInputSchema,
    handler: async (ctx, input: VerifyPolicyInput) =>
      runCommand(ctx, 'verifyPolicy', 'verify-policy', { 'policy-package': input.policyPackage }),
  },

  showTask: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.showTask,
    input: ShowTaskInputSchema,
    handler: async (ctx, input: ShowTaskInput) =>
      runCommand(ctx, 'showTask', 'show-task', {
        'task-id': input.taskId,
        'details-level': input.detailsLevel,
      }),
  },

  listGateways: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listGateways,
    input: ListGatewaysInputSchema,
    handler: async (ctx, input: ListGatewaysInput) =>
      runCommand(ctx, 'listGateways', 'show-gateways-and-servers', {
        limit: input.limit,
        offset: input.offset,
        'details-level': input.detailsLevel,
      }),
  },
};
