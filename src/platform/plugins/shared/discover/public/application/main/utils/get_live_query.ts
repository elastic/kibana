/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AggregateQuery, Query } from '@kbn/es-query';
import { isOfAggregateQueryType } from '@kbn/es-query';
import type { UnifiedSearchDraft } from '@kbn/unified-search-plugin/public';

/**
 * The query in the editor now. An ES|QL edit that was not run yet lives in the search draft, and
 * the app state keeps the query that was run until the user runs the edit.
 */
export const getLiveQuery = (
  draft: UnifiedSearchDraft | undefined,
  query: Query | AggregateQuery | undefined
): Query | AggregateQuery | undefined => {
  const draftQuery = draft?.query;
  return isOfAggregateQueryType(draftQuery) ? draftQuery : query;
};
