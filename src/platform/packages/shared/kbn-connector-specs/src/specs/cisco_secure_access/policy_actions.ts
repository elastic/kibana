/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { JsonObject } from './client';
import { apiUrl, compact, matchKey, objectOrEmpty, scanPages } from './client';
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

/** Reads the lists until one named `name` (case-insensitive) is found, or every list was read. */
const findListsByName = async (ctx: ActionContext, name: string, firstOnly: boolean) => {
  const key = matchKey(name);
  const isMatch = (list: JsonObject) => matchKey(list.name) === key;
  const scan = await scanPages(ctx, DESTINATION_LISTS_PATH, (items) =>
    firstOnly ? items.some(isMatch) : false
  );
  return { ...scan, matches: scan.items.filter(isMatch) };
};

/** Maps each requested value (case-insensitive) to the ids of the list entries holding it. */
const findEntries = async (ctx: ActionContext, destinationListId: number, values: string[]) => {
  const wanted = new Set(values.map(matchKey));
  const found = new Map<string, string[]>();
  const scan = await scanPages(ctx, destinationsPath(destinationListId), (items) => {
    const seen = new Set(items.map((item) => matchKey(item.destination)));
    return [...wanted].every((key) => seen.has(key));
  });
  for (const item of scan.items) {
    const key = matchKey(item.destination);
    if (wanted.has(key) && (typeof item.id === 'string' || typeof item.id === 'number')) {
      found.set(key, [...(found.get(key) ?? []), String(item.id)]);
    }
  }
  const { pagesScanned, complete, total } = scan;
  return { found, pagesScanned, complete, total, entriesRead: scan.items.length };
};

export const policyActions: ConnectorSpec['actions'] = {
  listDestinationLists: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listDestinationLists,
    input: ListDestinationListsInputSchema,
    handler: async (ctx, input: ListDestinationListsInput) => {
      if (input.destinationListId !== undefined) {
        const { data } = await ctx.client.get(apiUrl(ctx, listPath(input.destinationListId)));
        const body = objectOrEmpty(data);
        return { status: body.status, data: [body.data] };
      }
      if (input.name !== undefined) {
        const { matches, pagesScanned, complete } = await findListsByName(ctx, input.name, false);
        return { count: matches.length, pagesScanned, complete, data: matches };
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
      const requested = [...new Map(input.destinations.map((v) => [matchKey(v), v])).values()];
      const { found, pagesScanned } = await findEntries(ctx, input.destinationListId, requested);
      const alreadyPresent = requested.filter((value) => found.has(matchKey(value)));
      const toAdd = requested.filter((value) => !found.has(matchKey(value)));
      const summary = { destinationListId: input.destinationListId, requested, alreadyPresent };
      if (toAdd.length === 0) {
        return { ...summary, added: [], pagesScanned, status: null, data: null };
      }
      const { data } = await ctx.client.post(
        apiUrl(ctx, destinationsPath(input.destinationListId)),
        toAdd.map((destination) => compact({ destination, comment: input.comment }))
      );
      const body = objectOrEmpty(data);
      return { ...summary, added: toAdd, pagesScanned, status: body.status, data: body.data };
    },
  },

  removeDestination: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.removeDestination,
    input: RemoveDestinationInputSchema,
    handler: async (ctx, input: RemoveDestinationInput) => {
      const { destinationListId } = input;
      let ids: string[] = input.destinationIds ?? [];
      let notFound: string[] = [];
      let pagesScanned = 0;
      if (input.destinations) {
        const lookup = await findEntries(ctx, destinationListId, input.destinations);
        pagesScanned = lookup.pagesScanned;
        ids = [...lookup.found.values()].flat();
        notFound = input.destinations.filter((value) => !lookup.found.has(matchKey(value)));
        if (ids.length === 0) {
          const hint = lookup.complete
            ? ''
            : `; read ${lookup.entriesRead} of ${lookup.total ?? 'unknown'} entries, pass destinationIds from listDestinations`;
          throw new Error(
            `removeDestination found none of the destinations in list ${destinationListId}${hint}`
          );
        }
      }
      const numericIds = ids.map(Number);
      if (!numericIds.every(Number.isSafeInteger)) {
        throw new Error('removeDestination: every destinationIds value must be a safe integer');
      }
      const { data } = await ctx.client.delete(
        apiUrl(ctx, `${destinationsPath(destinationListId)}/remove`),
        { data: numericIds }
      );
      const body = objectOrEmpty(data);
      return {
        destinationListId,
        removedIds: ids,
        notFound,
        pagesScanned,
        status: body.status,
        data: body.data,
      };
    },
  },

  createDestinationList: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createDestinationList,
    input: CreateDestinationListInputSchema,
    handler: async (ctx, input: CreateDestinationListInput) => {
      const { matches } = await findListsByName(ctx, input.name, true);
      if (matches.length > 0) {
        const existing = matches[0];
        if (typeof existing.access === 'string' && existing.access !== input.access) {
          throw new Error(
            `createDestinationList: a destination list named "${existing.name}" already exists with access "${existing.access}", not "${input.access}"; use another name`
          );
        }
        return { alreadyExists: true, status: null, data: existing };
      }
      const { data } = await ctx.client.post(apiUrl(ctx, DESTINATION_LISTS_PATH), {
        name: input.name,
        access: input.access,
        isGlobal: false,
        bundleTypeId: 2,
      });
      const body = objectOrEmpty(data);
      return { alreadyExists: false, status: body.status, data: body.data };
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
        status: objectOrEmpty(data).status ?? null,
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
