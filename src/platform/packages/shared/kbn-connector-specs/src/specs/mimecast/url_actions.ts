/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { gatewayPost } from './client';
import type { CreateManagedUrlInput, DeleteManagedUrlInput, ListManagedUrlsInput } from './types';
import {
  CreateManagedUrlInputSchema,
  DeleteManagedUrlInputSchema,
  ListManagedUrlsInputSchema,
} from './types';

export const urlActions: ConnectorSpec['actions'] = {
  createManagedUrl: {
    isTool: false,
    scope: 'write',
    description:
      'Create a Mimecast URL Protection managed URL entry that blocks or permits a URL or domain. matchType explicit matches the full URL, domain the whole domain. For permit only, disableRewrite and disableUserAwareness can be set; disableLogClick stops click logging. The URL must not contain a fragment (#). Returns the entry id.',
    input: CreateManagedUrlInputSchema,
    handler: async (ctx, input: CreateManagedUrlInput) =>
      gatewayPost(ctx, 'createManagedUrl', '/api/ttp/url/create-managed-url', {
        url: input.url,
        action: input.action,
        matchType: input.matchType,
        comment: input.comment,
        disableRewrite: input.disableRewrite,
        disableLogClick: input.disableLogClick,
        disableUserAwareness: input.disableUserAwareness,
      }),
  },

  listManagedUrls: {
    isTool: true,
    scope: 'read',
    description:
      'List Mimecast URL Protection managed URL entries (blocked or permitted URLs and domains). Give domainOrUrl or domainOrComment (Mimecast needs at least one); exactMatch true matches the whole URL (a bare domain then finds nothing) and filterBy {fieldName: overridetype, value: all, permitted or blocked}. Returns the first page of entries with their ids, domain, action and match type.',
    input: ListManagedUrlsInputSchema,
    handler: async (ctx, input: ListManagedUrlsInput) =>
      gatewayPost(ctx, 'listManagedUrls', '/api/ttp/url/get-all-managed-urls', {
        domainOrUrl: input.domainOrUrl,
        domainOrComment: input.domainOrComment,
        exactMatch: input.exactMatch,
        filterBy: input.filterBy,
      }),
  },

  deleteManagedUrl: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete one Mimecast URL Protection managed URL entry by its id (from listManagedUrls or createManagedUrl).',
    input: DeleteManagedUrlInputSchema,
    handler: async (ctx, input: DeleteManagedUrlInput) => {
      await gatewayPost(ctx, 'deleteManagedUrl', '/api/ttp/url/delete-managed-url', {
        id: input.id,
      });
      return { id: input.id, deleted: true };
    },
  },
};
