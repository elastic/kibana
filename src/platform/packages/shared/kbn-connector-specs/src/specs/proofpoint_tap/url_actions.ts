/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { API_ORIGIN } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { DecodeUrlInput } from './types';
import { DecodeUrlInputSchema } from './types';

export const urlActions: ConnectorSpec['actions'] = {
  decodeUrl: {
    isTool: true,
    // A POST that only reads: TAP decodes the links and changes nothing.
    scope: 'read',
    description: ACTION_DESCRIPTIONS.decodeUrl,
    input: DecodeUrlInputSchema,
    handler: async (ctx, input: DecodeUrlInput) => {
      const { data } = await ctx.client.post(`${API_ORIGIN}/v2/url/decode`, { urls: input.urls });
      return data;
    },
  },
};
