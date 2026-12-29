/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, compact } from './client';
import { DESTINATION_LISTS_PATH } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AddDestinationInput,
  CreateDestinationListInput,
  DestinationListIdInput,
  ListAccessPoliciesInput,
  ListDestinationListsInput,
  ListDestinationsInput,
  RemoveDestinationInput,
} from './types';
import {
  AddDestinationInputSchema,
  CreateDestinationListInputSchema,
  DestinationListIdInputSchema,
  ListAccessPoliciesInputSchema,
  ListDestinationListsInputSchema,
  ListDestinationsInputSchema,
  RemoveDestinationInputSchema,
} from './types';

const listPath = (destinationListId: number): string =>
  `${DESTINATION_LISTS_PATH}/${destinationListId}`;
const destinationsPath = (destinationListId: number): string =>
  `${listPath(destinationListId)}/destinations`;

export const policyActions: ConnectorSpec['actions'] = {
  listDestinationLists: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listDestinationLists,
    input: ListDestinationListsInputSchema,
    handler: async (ctx, input: ListDestinationListsInput) => {
      if (input.destinationListId !== undefined) {
        const { data } = await ctx.client.get(apiUrl(ctx, listPath(input.destinationListId)));
        return { status: data?.status, data: [data?.data] };
      }
      const { data } = await ctx.client.get(apiUrl(ctx, DESTINATION_LISTS_PATH), {
        params: { page: input.page, limit: input.limit },
      });
      return data;
    },
  },

  listDestinations: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listDestinations,
    input: ListDestinationsInputSchema,
    handler: async (ctx, input: ListDestinationsInput) => {
      const { data } = await ctx.client.get(
        apiUrl(ctx, destinationsPath(input.destinationListId)),
        { params: { page: input.page, limit: input.limit } }
      );
      return data;
    },
  },

  addDestination: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addDestination,
    input: AddDestinationInputSchema,
    handler: async (ctx, input: AddDestinationInput) => {
      const { data } = await ctx.client.post(
        apiUrl(ctx, destinationsPath(input.destinationListId)),
        input.destinations.map((destination) => compact({ destination, comment: input.comment }))
      );
      return data;
    },
  },

  removeDestination: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.removeDestination,
    input: RemoveDestinationInputSchema,
    handler: async (ctx, input: RemoveDestinationInput) => {
      const { data } = await ctx.client.delete(
        apiUrl(ctx, `${destinationsPath(input.destinationListId)}/remove`),
        { data: input.destinationIds }
      );
      return data;
    },
  },

  createDestinationList: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createDestinationList,
    input: CreateDestinationListInputSchema,
    handler: async (ctx, input: CreateDestinationListInput) => {
      const { data } = await ctx.client.post(apiUrl(ctx, DESTINATION_LISTS_PATH), {
        name: input.name,
        access: input.access,
        isGlobal: false,
        bundleTypeId: 2,
      });
      return data;
    },
  },

  deleteDestinationList: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteDestinationList,
    input: DestinationListIdInputSchema,
    handler: async (ctx, input: DestinationListIdInput) => {
      const { data } = await ctx.client.delete(apiUrl(ctx, listPath(input.destinationListId)));
      return {
        destinationListId: input.destinationListId,
        deleted: true,
        status: data?.status ?? null,
      };
    },
  },

  listAccessPolicies: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listAccessPolicies,
    input: ListAccessPoliciesInputSchema,
    handler: async (ctx, input: ListAccessPoliciesInput) => {
      const { data } = await ctx.client.get(apiUrl(ctx, '/policies/v2/rules'), {
        params: compact({ limit: input.limit, offset: input.offset, ruleName: input.ruleName }),
      });
      return data;
    },
  },
};
