/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  configRequest,
  deleteNode,
  entryXpath,
  getEntry,
  objectXpath,
  opRequest,
  requireFirewallTarget,
  targetParam,
  writeResult,
  xmlEscape,
  xpathLiteral,
} from './client';
import {
  GetCustomUrlCategoryInputSchema,
  GetUrlCategoryInputSchema,
  UrlListChangeInputSchema,
} from './url_types';
import type {
  GetCustomUrlCategoryInput,
  GetUrlCategoryInput,
  UrlListChangeInput,
} from './url_types';

const categoryXpath = (ctx: ActionContext, action: string, name: string, shared?: boolean) =>
  entryXpath(`${objectXpath(ctx, action, shared)}/profiles/custom-url-category`, name);

export const urlActions: ConnectorSpec['actions'] = {
  blockUrl: {
    isTool: false,
    scope: 'destroy',
    description:
      'Add a URL or domain pattern (no scheme) to a custom URL category of type URL List in the candidate configuration; the category is created when it does not exist, and an existing category is set to type URL List. A deny rule must use the category (customBlockRule urlCategory). Takes effect after commit. Reverse with unblockUrl.',
    input: UrlListChangeInputSchema,
    handler: async (ctx, input: UrlListChangeInput) => {
      // PAN-OS 9 and later refuse a custom URL category without a type.
      const response = await configRequest(ctx, 'blockUrl', 'set', {
        xpath: categoryXpath(ctx, 'blockUrl', input.categoryName, input.shared),
        element: `<list><member>${xmlEscape(input.url)}</member></list><type>URL List</type>`,
      });
      return writeResult(response);
    },
  },

  unblockUrl: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove a URL or domain pattern, exactly as it was added, from a custom URL category in the candidate configuration. Returns outcome deleted or notFound. Takes effect after commit.',
    input: UrlListChangeInputSchema,
    handler: async (ctx, input: UrlListChangeInput) =>
      deleteNode(
        ctx,
        'unblockUrl',
        `${categoryXpath(
          ctx,
          'unblockUrl',
          input.categoryName,
          input.shared
        )}/list/member[text()=${xpathLiteral(input.url)}]`
      ),
  },

  getCustomUrlCategory: {
    isTool: true,
    scope: 'read',
    description:
      'Get one custom URL category (candidate configuration) by name with its URL list (entry.list.member[]), or no entry when it does not exist.',
    input: GetCustomUrlCategoryInputSchema,
    handler: async (ctx, input: GetCustomUrlCategoryInput) => {
      const entry = await getEntry(
        ctx,
        'getCustomUrlCategory',
        categoryXpath(ctx, 'getCustomUrlCategory', input.name, input.shared)
      );
      return entry ? { entry } : {};
    },
  },

  getUrlCategory: {
    isTool: true,
    scope: 'read',
    description:
      'Look up the URL category of a URL or domain on the firewall. On Panorama it runs on the managed firewall named by the connection. Needs a URL Filtering licence. Returns result as the device prints it.',
    input: GetUrlCategoryInputSchema,
    handler: async (ctx, input: GetUrlCategoryInput) => {
      requireFirewallTarget(ctx, 'getUrlCategory');
      const response = await opRequest(
        ctx,
        'getUrlCategory',
        `<test><url>${xmlEscape(input.url)}</url></test>`,
        targetParam(ctx)
      );
      return { result: response.result ?? null };
    },
  },
};
