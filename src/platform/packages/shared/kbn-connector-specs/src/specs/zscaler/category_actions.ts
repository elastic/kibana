/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { apiUrl } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { CategoryIdInput, CategoryUrlsInput, ListCategoriesInput } from './types';
import { CategoryIdInputSchema, CategoryUrlsInputSchema, ListCategoriesInputSchema } from './types';

const categoryPath = (categoryId: string) => `/urlCategories/${encodeURIComponent(categoryId)}`;

/**
 * Adds or removes URLs of a custom category. The action parameter is always sent: without it
 * ZIA replaces every URL of the category with the body.
 */
const editCategory = async (
  ctx: ActionContext,
  action: 'ADD_TO_LIST' | 'REMOVE_FROM_LIST',
  input: CategoryUrlsInput
) => {
  const { data } = await ctx.client.put(
    apiUrl(ctx, categoryPath(input.categoryId)),
    { id: input.categoryId, configuredName: input.configuredName, urls: input.urls },
    { params: { action } }
  );
  return data;
};

export const categoryActions: ConnectorSpec['actions'] = {
  listUrlCategories: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listUrlCategories,
    input: ListCategoriesInputSchema,
    handler: async (ctx, input: ListCategoriesInput) => {
      const { data } = await ctx.client.get(apiUrl(ctx, '/urlCategories'), {
        params: {
          customOnly: input.customOnly,
          includeOnlyUrlKeywordCounts: input.includeOnlyUrlKeywordCounts,
        },
      });
      return data;
    },
  },

  getUrlCategory: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getUrlCategory,
    input: CategoryIdInputSchema,
    handler: async (ctx, input: CategoryIdInput) => {
      const { data } = await ctx.client.get(apiUrl(ctx, categoryPath(input.categoryId)));
      return data;
    },
  },

  addUrlToCategory: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addUrlToCategory,
    input: CategoryUrlsInputSchema,
    handler: async (ctx, input: CategoryUrlsInput) => editCategory(ctx, 'ADD_TO_LIST', input),
  },

  removeUrlFromCategory: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.removeUrlFromCategory,
    input: CategoryUrlsInputSchema,
    handler: async (ctx, input: CategoryUrlsInput) => editCategory(ctx, 'REMOVE_FROM_LIST', input),
  },
};
