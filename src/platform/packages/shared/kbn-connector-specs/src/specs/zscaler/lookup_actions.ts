/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { LookupInput, SandboxReportInput } from './types';
import { LookupInputSchema, NoInputSchema, SandboxReportInputSchema } from './types';

export const lookupActions: ConnectorSpec['actions'] = {
  lookupUrlClassification: {
    isTool: true,
    // ZIA takes the URLs as a POST body; the call only reads.
    scope: 'read',
    description: ACTION_DESCRIPTIONS.lookupUrlClassification,
    input: LookupInputSchema,
    handler: async (ctx, input: LookupInput) => {
      const { data } = await ctx.client.post(apiUrl(ctx, '/urlLookup'), input.urls);
      return data;
    },
  },

  getSandboxReport: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getSandboxReport,
    input: SandboxReportInputSchema,
    handler: async (ctx, input: SandboxReportInput) => {
      const { data } = await ctx.client.get(
        apiUrl(ctx, `/sandbox/report/${encodeURIComponent(input.md5Hash)}`),
        { params: { details: input.details } }
      );
      return data;
    },
  },

  getActivationStatus: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getActivationStatus,
    input: NoInputSchema,
    handler: async (ctx) => {
      const { data } = await ctx.client.get(apiUrl(ctx, '/status'));
      return data;
    },
  },

  activateChanges: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.activateChanges,
    input: NoInputSchema,
    handler: async (ctx) => {
      // An empty JSON body makes the client send Content-Type: application/json; without it ZIA answers 415.
      const { data } = await ctx.client.post(apiUrl(ctx, '/status/activate'), {});
      return data;
    },
  },
};
