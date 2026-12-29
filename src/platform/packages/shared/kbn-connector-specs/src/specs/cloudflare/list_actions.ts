/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { accountPath, resolveAccountId, type CloudflareEnvelope } from './client';
import {
  AddIpListItemInputSchema,
  CreateIpListInputSchema,
  DeleteIpListInputSchema,
  GetIpListBulkOperationInputSchema,
  ListIpListItemsInputSchema,
  ListIpListsInputSchema,
  RemoveIpListItemInputSchema,
  type AddIpListItemInput,
  type CreateIpListInput,
  type DeleteIpListInput,
  type GetIpListBulkOperationInput,
  type ListIpListItemsInput,
  type ListIpListsInput,
  type RemoveIpListItemInput,
} from './types';

interface IpList {
  id: string;
  name?: string;
  kind?: string;
  num_items?: number;
  description?: string;
}

const listsPath = (action: string, ctx: ActionContext, accountId?: string) =>
  `${accountPath(resolveAccountId(ctx, action, accountId))}/rules/lists`;

const itemsPath = (
  action: string,
  ctx: ActionContext,
  input: { accountId?: string; listId: string }
) => `${listsPath(action, ctx, input.accountId)}/${encodeURIComponent(input.listId)}/items`;

export const listActions: ConnectorSpec['actions'] = {
  addIpListItem: {
    isTool: false,
    scope: 'write',
    description:
      'Add an IP address or CIDR with an optional comment to an account IP list. Asynchronous: returns result.operation_id for getIpListBulkOperation.',
    input: AddIpListItemInputSchema,
    handler: async (ctx, input: AddIpListItemInput) => {
      const response = await ctx.client.post<CloudflareEnvelope>(
        itemsPath('addIpListItem', ctx, input),
        [{ ip: input.ip, ...(input.comment !== undefined ? { comment: input.comment } : {}) }]
      );
      return response.data;
    },
  },

  listIpLists: {
    isTool: true,
    scope: 'read',
    description:
      "List the account's custom lists in a compact form: total and every list (id, name, kind, num_items, description). IP lists have kind ip; use the id with listIpListItems. raw returns Cloudflare's full response instead.",
    input: ListIpListsInputSchema,
    handler: async (ctx, input: ListIpListsInput) => {
      const response = await ctx.client.get<CloudflareEnvelope<IpList[]>>(
        listsPath('listIpLists', ctx, input.accountId)
      );
      if (input.raw) {
        return response.data;
      }
      const lists = response.data?.result ?? [];
      return {
        total: lists.length,
        result: lists.map(({ id, name, kind, num_items: numItems, description }) => ({
          id,
          name,
          kind,
          num_items: numItems,
          description,
        })),
      };
    },
  },

  removeIpListItem: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove items by item id from an account IP list in one asynchronous operation. Returns result.operation_id for getIpListBulkOperation.',
    input: RemoveIpListItemInputSchema,
    handler: async (ctx, input: RemoveIpListItemInput) => {
      const response = await ctx.client.delete<CloudflareEnvelope>(
        itemsPath('removeIpListItem', ctx, input),
        { data: { items: input.itemIds.map((itemId) => ({ id: itemId })) } }
      );
      return response.data;
    },
  },

  createIpList: {
    isTool: false,
    scope: 'write',
    description:
      'Create an account IP list (kind ip) from a name and an optional description. Returns the list id for addIpListItem.',
    input: CreateIpListInputSchema,
    handler: async (ctx, input: CreateIpListInput) => {
      const response = await ctx.client.post<CloudflareEnvelope>(
        listsPath('createIpList', ctx, input.accountId),
        {
          name: input.name,
          kind: 'ip',
          ...(input.description !== undefined ? { description: input.description } : {}),
        }
      );
      return response.data;
    },
  },

  deleteIpList: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete an account IP list by its id, with every item it holds. Destructive and not reversible. Synchronous: it returns the deleted list id, not an operation id, so there is nothing to poll afterwards.',
    input: DeleteIpListInputSchema,
    handler: async (ctx, input: DeleteIpListInput) => {
      const response = await ctx.client.delete<CloudflareEnvelope>(
        `${listsPath('deleteIpList', ctx, input.accountId)}/${encodeURIComponent(input.listId)}`
      );
      return response.data;
    },
  },

  listIpListItems: {
    isTool: true,
    scope: 'read',
    description:
      'List the items (id, ip, comment) of an account IP list, one page per call; pass result_info.cursors.after as cursor for the next page.',
    input: ListIpListItemsInputSchema,
    handler: async (ctx, input: ListIpListItemsInput) => {
      const response = await ctx.client.get<CloudflareEnvelope>(
        itemsPath('listIpListItems', ctx, input),
        { params: { search: input.search, per_page: input.perPage, cursor: input.cursor } }
      );
      return response.data;
    },
  },

  getIpListBulkOperation: {
    isTool: true,
    scope: 'read',
    description:
      'Read once the status (pending, running, completed or failed with error) of an IP list bulk operation, using the operation id returned when items were added to or removed from the list.',
    input: GetIpListBulkOperationInputSchema,
    handler: async (ctx, input: GetIpListBulkOperationInput) => {
      const response = await ctx.client.get<CloudflareEnvelope>(
        `${listsPath('getIpListBulkOperation', ctx, input.accountId)}/bulk_operations/${encodeURIComponent(
          input.operationId
        )}`
      );
      return response.data;
    },
  },
};
