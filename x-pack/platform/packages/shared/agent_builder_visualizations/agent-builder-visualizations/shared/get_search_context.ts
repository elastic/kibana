/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toStoredFilters } from '@kbn/as-code-filters-transforms';
import { toStoredQuery } from '@kbn/as-code-shared-transforms';
import type { VisualizationContext } from '@kbn/agent-builder-visualizations-common';
import type { Filter, ProjectRouting, Query } from '@kbn/es-query';
import type { ESQLControlVariable } from '@kbn/esql-types';

export interface SearchContext {
  query?: Query;
  filters?: Filter[];
  esqlVariables?: ESQLControlVariable[];
  isApproximate?: boolean;
  projectRouting?: ProjectRouting;
}

/** The dashboard query, filters, ES|QL variables, approximation and project routing a copied panel was shown with, in their stored shape. */
export const getSearchContext = (context: VisualizationContext | undefined): SearchContext => {
  const query = toStoredQuery(context?.query);
  const filters = toStoredFilters(context?.filters) as Filter[] | undefined;
  return {
    ...(query && { query }),
    ...(filters?.length && { filters }),
    ...(context?.esql_variables?.length && {
      esqlVariables: context.esql_variables,
    }),
    ...(context?.is_approximate && { isApproximate: true }),
    ...(context?.project_routing && { projectRouting: context.project_routing }),
  };
};
