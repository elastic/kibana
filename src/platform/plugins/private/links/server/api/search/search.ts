/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getMeta } from '@kbn/as-code-shared-schemas';
import { toAsCodeTags } from '@kbn/as-code-shared-transforms';
import { findWithTagFilter } from '@kbn/as-code-utils';
import type { RequestHandlerContext } from '@kbn/core/server';
import { LINKS_LIBRARY_TYPE } from '../../../common/constants';
import type { StoredLinksState } from '../../links_saved_object';
import type { LinksSearchRequestParams, LinksSearchResponseBody } from './types';

export async function search(
  requestCtx: RequestHandlerContext,
  searchParams: LinksSearchRequestParams
): Promise<LinksSearchResponseBody> {
  const { core } = await requestCtx.resolve(['core']);

  // Plain listings get a deterministic newest-first order; search requests keep relevance.
  const sortOptions = searchParams.query
    ? {}
    : { sortField: 'updated_at', sortOrder: 'desc' as const };

  const soResponse = await findWithTagFilter<StoredLinksState>(
    core.savedObjects.client,
    {
      type: LINKS_LIBRARY_TYPE,
      searchFields: ['title^3', 'description'],
      fields: ['description', 'title'],
      search: searchParams.query,
      perPage: searchParams.per_page,
      page: searchParams.page ? +searchParams.page : undefined,
      defaultSearchOperator: 'AND',
      ...sortOptions,
    },
    searchParams
  );

  return {
    data: soResponse.saved_objects.map((so) => {
      const { description, title } = so.attributes;
      const { tags } = toAsCodeTags(so.references);

      return {
        id: so.id,
        data: {
          ...(description && { description }),
          tags,
          title,
        },
        meta: getMeta(so),
      };
    }),
    meta: { page: soResponse.page, per_page: soResponse.per_page, total: soResponse.total },
  };
}
