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
import type {
  AddEntityToListInput,
  GetListEntitiesInput,
  RemoveEntityFromListInput,
  SearchListsInput,
} from './types';
import {
  AddEntityToListInputSchema,
  GetListEntitiesInputSchema,
  RemoveEntityFromListInputSchema,
  SearchListsInputSchema,
} from './types';

const LIST_API = `${API_ORIGIN}/list`;

const listUrl = (listId: string, path: string): string =>
  `${LIST_API}/${encodeURIComponent(listId)}/${path}`;

/** The vendor takes an entity either by id or by type plus name. */
const toEntity = ({ entityId, entityType, entityName }: RemoveEntityFromListInput) =>
  entityId !== undefined ? { id: entityId } : { type: entityType, name: entityName };

export const listActions: ConnectorSpec['actions'] = {
  searchLists: {
    isTool: true,
    scope: 'read',
    description:
      'Find Recorded Future lists (watch lists, block lists and other entity lists) by text in their name and by list type, and return their ids, names and types. ' +
      'One call returns at most 100 lists; there is no paging. Use a returned id with getListEntities or addEntityToList.',
    input: SearchListsInputSchema,
    handler: async (ctx, input: SearchListsInput) => {
      const { data } = await ctx.client.post(`${LIST_API}/search`, input);
      return data;
    },
  },

  getListEntities: {
    isTool: true,
    scope: 'read',
    description:
      'Return every entity on a Recorded Future list with its status (pending, processing or ready), added time and context, ' +
      'with total, the number of entities. Recorded Future returns the whole list in one answer, so a long list gives a large result.',
    input: GetListEntitiesInputSchema,
    handler: async (ctx, input: GetListEntitiesInput) => {
      const { data: entities } = await ctx.client.get<unknown>(listUrl(input.listId, 'entities'));
      if (!Array.isArray(entities)) {
        throw new Error('Recorded Future answered the list entities request without a list');
      }
      return { total: entities.length, entities };
    },
  },

  addEntityToList: {
    isTool: true,
    scope: 'destroy',
    description:
      'Add one entity to a Recorded Future list (for example a block or watch list), by entity id or by type plus name, optionally with a context object; ' +
      'the annotation key of the context is shown in the portal, and a new context replaces the old one. ' +
      'Returns result: added, updated (context changed) or unchanged (already on the list). Confirm with getListEntities.',
    input: AddEntityToListInputSchema,
    handler: async (ctx, input: AddEntityToListInput) => {
      const { context } = input;
      const { data } = await ctx.client.post(listUrl(input.listId, 'entity/add'), {
        entity: toEntity(input),
        ...(context !== undefined ? { context } : {}),
      });
      return data;
    },
  },

  removeEntityFromList: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove one entity from a Recorded Future list, by entity id or by type plus name. ' +
      'Returns result: removed, or unchanged when the entity was not on the list. The entity context is lost.',
    input: RemoveEntityFromListInputSchema,
    handler: async (ctx, input: RemoveEntityFromListInput) => {
      const { data } = await ctx.client.post(listUrl(input.listId, 'entity/remove'), {
        entity: toEntity(input),
      });
      return data;
    },
  },
};
