/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { apiUrl, defined, vendorError } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AppendToUrlListInput,
  DeleteUrlListInput,
  ListUrlListsInput,
  UpdateUrlListInput,
} from './types';
import {
  AppendToUrlListInputSchema,
  DeleteUrlListInputSchema,
  DeployUrlListsInputSchema,
  ListUrlListsInputSchema,
  UpdateUrlListInputSchema,
} from './types';

const URL_LIST_PATH = '/api/v2/policy/urllist';
const listPath = (listId: number) => `${URL_LIST_PATH}/${encodeURIComponent(String(listId))}`;

/** Appends to or replaces the entries of a list; Netskope needs the list's name and match type. */
const changeUrlList = async (
  ctx: ActionContext,
  action: 'appendToUrlList' | 'updateUrlList',
  input: AppendToUrlListInput | UpdateUrlListInput
) => {
  const mode = action === 'appendToUrlList' ? 'append' : 'replace';
  const { data } = await ctx.client
    .patch(apiUrl(ctx, `${listPath(input.listId)}/${mode}`), {
      name: input.name,
      data: { urls: input.urls, type: input.type },
    })
    .catch(vendorError(action));
  return data;
};

export const urlListActions: ConnectorSpec['actions'] = {
  listUrlLists: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listUrlLists,
    input: ListUrlListsInputSchema,
    handler: async (ctx, input: ListUrlListsInput) => {
      const path = input.listId === undefined ? URL_LIST_PATH : listPath(input.listId);
      const { data } = await ctx.client
        .get(apiUrl(ctx, path), { params: defined({ pending: input.pending, field: input.field }) })
        .catch(vendorError('listUrlLists'));
      return data;
    },
  },

  appendToUrlList: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.appendToUrlList,
    input: AppendToUrlListInputSchema,
    handler: async (ctx, input: AppendToUrlListInput) =>
      changeUrlList(ctx, 'appendToUrlList', input),
  },

  updateUrlList: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateUrlList,
    input: UpdateUrlListInputSchema,
    handler: async (ctx, input: UpdateUrlListInput) => changeUrlList(ctx, 'updateUrlList', input),
  },

  deployUrlLists: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deployUrlLists,
    input: DeployUrlListsInputSchema,
    handler: async (ctx) => {
      const { data } = await ctx.client
        .post(apiUrl(ctx, `${URL_LIST_PATH}/deploy`))
        .catch(vendorError('deployUrlLists'));
      return data;
    },
  },

  deleteUrlList: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteUrlList,
    input: DeleteUrlListInputSchema,
    handler: async (ctx, input: DeleteUrlListInput) => {
      await ctx.client
        .delete(apiUrl(ctx, listPath(input.listId)))
        .catch(vendorError('deleteUrlList'));
      return { listId: input.listId, deleted: true };
    },
  },
};
