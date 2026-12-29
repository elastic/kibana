/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelDiscoverParams } from '@kbn/discover-utils';
import { getEsqlDiscoverParams } from '@kbn/esql-controls-utils';
import type { ChangePointGridSearchRequest } from './resolve_change_point_grid_search_request';

/** Builds a Discover location for the query and context the panel is currently showing. */
export const getChangePointGridDiscoverLocatorParams = async ({
  esql,
  searchContext,
  parentApi,
}: {
  esql: string;
  searchContext: ChangePointGridSearchRequest;
  parentApi?: unknown;
}): Promise<PanelDiscoverParams> => {
  const { query, esqlControls } = await getEsqlDiscoverParams({
    esql,
    query: searchContext.inputQuery,
    filters: searchContext.filters,
    parentApi,
  });

  return {
    query,
    timeRange: searchContext.timeRange,
    esqlApproximation: searchContext.isApproximate,
    ...(esqlControls ? { esqlControls } : {}),
  };
};
