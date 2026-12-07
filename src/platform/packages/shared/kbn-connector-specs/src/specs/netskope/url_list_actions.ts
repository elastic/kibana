/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { apiUrl, defined, objectOrEmpty } from './client';
import { VENDOR } from './constants';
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

/**
 * Appends to or replaces the entries of a list. The body carries the list's name and match type;
 * when the caller leaves one out, the list is read first and its current value is sent.
 */
const changeUrlList = async (
  ctx: ActionContext,
  action: 'appendToUrlList' | 'updateUrlList',
  input: AppendToUrlListInput | UpdateUrlListInput
) => {
  const mode = action === 'appendToUrlList' ? 'append' : 'replace';
  let { name, type } = input;
  if (name === undefined || type === undefined) {
    const { data } = await ctx.client.get(apiUrl(ctx, listPath(input.listId)));
    const current = objectOrEmpty(data);
    name ??= typeof current.name === 'string' ? current.name : undefined;
    const currentType = objectOrEmpty(current.data).type;
    type ??= currentType === 'exact' || currentType === 'regex' ? currentType : undefined;
    if (name === undefined || type === undefined) {
      throw new Error(
        `${VENDOR} ${action} failed: URL list ${input.listId} has no name or match type to keep; pass name and type`
      );
    }
  }
  const { data } = await ctx.client.patch(apiUrl(ctx, `${listPath(input.listId)}/${mode}`), {
    name,
    data: { urls: input.urls, type },
  });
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
      const { data } = await ctx.client.get(apiUrl(ctx, path), {
        params: defined({ pending: input.pending, field: input.field }),
      });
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
      const { data } = await ctx.client.post(apiUrl(ctx, `${URL_LIST_PATH}/deploy`));
      return data;
    },
  },

  deleteUrlList: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteUrlList,
    input: DeleteUrlListInputSchema,
    handler: async (ctx, input: DeleteUrlListInput) => {
      await ctx.client.delete(apiUrl(ctx, listPath(input.listId)));
      return { listId: input.listId, deleted: true };
    },
  },
};
