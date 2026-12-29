/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQueries } from '@kbn/react-query';
import type { FacetCounts, GranularRulesFacetCategory } from '../../../../../../common/api/detection_engine/rule_management';
import { convertRulesFilterToKQL } from '../../../../../../common/detection_engine/rule_management/rule_filtering';
import { fetchSearchRules } from '../../../../rule_management/api/api';
import { RULES_FACET_COUNTS_QUERY_KEY } from '../../../../rule_management/api/hooks/use_find_rules_query';
import type { FilterOptions } from '../../../../rule_management/logic';

interface CountsGroup {
  categories: GranularRulesFacetCategory[];
  filterOptions: FilterOptions;
}

const getCountsGroups = (filterOptions: FilterOptions): CountsGroup[] => {
  const main: CountsGroup = { categories: ['tags'], filterOptions };
  const groups = [main];

  const addFacet = (
    category: GranularRulesFacetCategory,
    isFiltered: boolean,
    reset: Partial<FilterOptions>
  ) => {
    if (isFiltered) {
      groups.push({
        categories: [category],
        filterOptions: { ...filterOptions, ...reset },
      });
    } else {
      main.categories.push(category);
    }
  };

  // Tags match all selected values. Their counts should reflect the current selection.
  // For the other facets, omit their own selection so users can see what else they can pick.
  const { enabled, showElasticRules, showCustomRules, ruleExecutionStatus, ruleTypes, severities } =
    filterOptions;
  addFacet('enabled', enabled !== undefined, { enabled: undefined });
  addFacet('source', showElasticRules || showCustomRules, {
    showElasticRules: false,
    showCustomRules: false,
  });
  addFacet('lastRunOutcome', ruleExecutionStatus !== undefined, {
    ruleExecutionStatus: undefined,
  });
  addFacet('type', Boolean(ruleTypes?.length), { ruleTypes: undefined });
  addFacet('severity', Boolean(severities?.length), { severities: undefined });

  return groups;
};

export const useInstalledRulesFacetCounts = (filterOptions: FilterOptions) => {
  const results = useQueries({
    queries: getCountsGroups(filterOptions).map(({ categories, filterOptions: filters }) => {
      const term = convertRulesFilterToKQL({ ...filters, filter: '' });
      const searchTerm = filters.filter.trim();

      return {
        queryKey: [...RULES_FACET_COUNTS_QUERY_KEY, categories, term, searchTerm],
        queryFn: async ({ signal }: { signal?: AbortSignal }) => {
          const response = await fetchSearchRules({
            signal,
            fields: ['name'],
            pagination: { page: 1, perPage: 1 },
            filter: { mode: 'KQL', term },
            search: searchTerm ? { term: searchTerm, mode: 'legacy' } : undefined,
            aggregations: { counts: categories },
          });
          return response.counts;
        },
      };
    }),
  });

  return {
    counts: results.reduce<FacetCounts>(
      (counts, { data }) => ({ ...counts, ...data }),
      {}
    ),
    hasError: results.some(({ isError }) => isError),
  };
};
