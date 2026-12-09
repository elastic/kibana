/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContentClient } from '@kbn/content-management-plugin/public';
import type { FinderAttributes, SavedObjectCommon } from '../../common';
import type { SavedObjectFinderFindItems } from './saved_object_finder';

/**
 * Creates a `findItems` function for SavedObjectFinder that searches with the content management `mSearch` client.
 */
export const getFindItemsFromContentClient =
  (contentClient: Pick<ContentClient, 'mSearch'>): SavedObjectFinderFindItems =>
  async ({ types, search, tags, limit }) => {
    const response = await contentClient.mSearch<SavedObjectCommon<FinderAttributes>>({
      contentTypes: types.map((type) => ({ contentTypeId: type })),
      query: {
        text: search,
        ...(tags ? { tags } : {}),
        limit,
      },
    });
    return { hits: response.hits };
  };
