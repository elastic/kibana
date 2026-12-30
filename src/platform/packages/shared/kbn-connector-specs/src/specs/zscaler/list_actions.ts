/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { apiUrl, stringList } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { IpsInput, UrlsInput } from './types';
import { IpsInputSchema, NoInputSchema, UrlsInputSchema } from './types';

type DenylistAction = 'ADD_TO_LIST' | 'REMOVE_FROM_LIST';

const DENYLIST_PATH = '/security/advanced';
const ALLOWLIST_PATH = '/security';

/** Adds entries to or removes entries from the denylist (one request). */
const editDenylist = async (ctx: ActionContext, action: DenylistAction, entries: string[]) => {
  const { data } = await ctx.client.post(
    apiUrl(ctx, `${DENYLIST_PATH}/blacklistUrls`),
    { blacklistUrls: entries },
    { params: { action } }
  );
  return data;
};

const readAllowlist = async (ctx: ActionContext): Promise<string[]> => {
  const { data } = await ctx.client.get(apiUrl(ctx, ALLOWLIST_PATH));
  if (typeof data !== 'object' || data === null) {
    // ZIA replaces the whole list on save, so an unreadable answer must not look like an empty list.
    throw new Error('ZIA returned an unexpected answer for the allowlist; nothing was changed.');
  }
  return stringList(data, 'whitelistUrls');
};

/** Saves the whole allowlist (ZIA replaces it) and returns the saved list. */
const saveAllowlist = async (ctx: ActionContext, whitelistUrls: string[]): Promise<string[]> => {
  const { data } = await ctx.client.put(apiUrl(ctx, ALLOWLIST_PATH), { whitelistUrls });
  return Array.isArray(data?.whitelistUrls) ? stringList(data, 'whitelistUrls') : whitelistUrls;
};

export const listActions: ConnectorSpec['actions'] = {
  blockUrl: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.blockUrl,
    input: UrlsInputSchema,
    handler: async (ctx, input: UrlsInput) => editDenylist(ctx, 'ADD_TO_LIST', input.urls),
  },

  unblockUrl: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.unblockUrl,
    input: UrlsInputSchema,
    handler: async (ctx, input: UrlsInput) => editDenylist(ctx, 'REMOVE_FROM_LIST', input.urls),
  },

  blockIp: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.blockIp,
    input: IpsInputSchema,
    handler: async (ctx, input: IpsInput) => editDenylist(ctx, 'ADD_TO_LIST', input.ips),
  },

  unblockIp: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.unblockIp,
    input: IpsInputSchema,
    handler: async (ctx, input: IpsInput) => editDenylist(ctx, 'REMOVE_FROM_LIST', input.ips),
  },

  getDenylist: {
    isTool: false,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getDenylist,
    input: NoInputSchema,
    handler: async (ctx) => {
      const { data } = await ctx.client.get(apiUrl(ctx, DENYLIST_PATH));
      return { blacklistUrls: stringList(data, 'blacklistUrls') };
    },
  },

  allowUrl: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.allowUrl,
    input: UrlsInputSchema,
    handler: async (ctx, input: UrlsInput) => {
      const current = await readAllowlist(ctx);
      const present = new Set(current);
      const requested = [...new Set(input.urls)];
      const added = requested.filter((url) => !present.has(url));
      const alreadyAllowed = requested.filter((url) => present.has(url));
      if (added.length === 0) {
        return { changed: false, added, alreadyAllowed, whitelistUrls: current };
      }
      const whitelistUrls = await saveAllowlist(ctx, [...current, ...added]);
      return { changed: true, added, alreadyAllowed, whitelistUrls };
    },
  },

  removeAllowedUrl: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.removeAllowedUrl,
    input: UrlsInputSchema,
    handler: async (ctx, input: UrlsInput) => {
      const current = await readAllowlist(ctx);
      const present = new Set(current);
      const requested = [...new Set(input.urls)];
      const removed = requested.filter((url) => present.has(url));
      const notFound = requested.filter((url) => !present.has(url));
      if (removed.length === 0) {
        return { changed: false, removed, notFound, whitelistUrls: current };
      }
      const drop = new Set(removed);
      const whitelistUrls = await saveAllowlist(
        ctx,
        current.filter((url) => !drop.has(url))
      );
      return { changed: true, removed, notFound, whitelistUrls };
    },
  },

  getAllowlist: {
    isTool: false,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getAllowlist,
    input: NoInputSchema,
    handler: async (ctx) => ({ whitelistUrls: await readAllowlist(ctx) }),
  },
};
