/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, getJson } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  GetThreatInput,
  ListThreatsInput,
  RemediateThreatInput,
  ThreatActionStatusInput,
} from './types';
import {
  GetThreatInputSchema,
  ListThreatsInputSchema,
  RemediateThreatInputSchema,
  ThreatActionStatusInputSchema,
} from './types';

export const threatActions: ConnectorSpec['actions'] = {
  listThreats: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listThreats,
    input: ListThreatsInputSchema,
    handler: async (ctx, input: ListThreatsInput) => getJson(ctx, ['threats'], input),
  },

  getThreat: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getThreat,
    input: GetThreatInputSchema,
    handler: async (ctx, input: GetThreatInput) => getJson(ctx, ['threats', input.threatId]),
  },

  remediateThreat: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.remediateThreat,
    input: RemediateThreatInputSchema,
    handler: async (ctx, input: RemediateThreatInput) => {
      const { data } = await ctx.client.post(apiUrl(ctx, 'threats', input.threatId), {
        action: input.action,
      });
      return data;
    },
  },

  getThreatActionStatus: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getThreatActionStatus,
    input: ThreatActionStatusInputSchema,
    handler: async (ctx, input: ThreatActionStatusInput) =>
      getJson(ctx, ['threats', input.threatId, 'actions', input.actionId]),
  },
};
