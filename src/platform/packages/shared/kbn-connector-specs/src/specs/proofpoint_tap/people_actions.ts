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
import type { TopClickersInput, VeryAttackedPeopleInput } from './types';
import { TopClickersInputSchema, VeryAttackedPeopleInputSchema } from './types';

export const peopleActions: ConnectorSpec['actions'] = {
  listVeryAttackedPeople: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listVeryAttackedPeople,
    input: VeryAttackedPeopleInputSchema,
    handler: async (ctx, input: VeryAttackedPeopleInput) => {
      const { window, size, page } = input;
      const { data } = await ctx.client.get(`${API_ORIGIN}/v2/people/vap`, {
        params: { window, size, page },
      });
      return data;
    },
  },

  listTopClickers: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listTopClickers,
    input: TopClickersInputSchema,
    handler: async (ctx, input: TopClickersInput) => {
      const { window, size, page } = input;
      const { data } = await ctx.client.get(`${API_ORIGIN}/v2/people/top-clickers`, {
        params: { window, size, page },
      });
      return data;
    },
  },
};
