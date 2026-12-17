/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { HttpSetup } from '@kbn/core-http-browser';
import { OBSERVABILITY_RULE_TYPE_IDS } from '@kbn/rule-data-utils';
import { ALERTING_V2_RULE_API_PATH } from '@kbn/alerting-v2-constants';
import { useKibana } from '../../hooks/use_kibana';
import { getHttpErrorStatus } from '../../common/http_error';

const FIND_RULES_PATH = '/internal/alerting/rules/_find';
const MAX_RULES = 1000;
const V2_PAGE_SIZE = 100;
const CLASSIC_UNAVAILABLE_STATUSES = [403];
const V2_UNAVAILABLE_STATUSES = [403, 404, 503];

export interface CatalogRule {
  name: string;
  tags: string[];
  family: 'classic' | 'universal';
}

interface RuleCatalog {
  rules: CatalogRule[];
  isComplete: boolean;
}

interface FindRulesResponse {
  data: Array<Pick<CatalogRule, 'name' | 'tags'>>;
  total: number;
}

interface FindV2RulesResponse {
  items: Array<{ metadata: { name: string; tags?: string[] | null } }>;
  total: number;
}

const findRules = async (
  http: HttpSetup,
  signal: AbortSignal | undefined
): Promise<RuleCatalog> => {
  const { data, total } = await http.post<FindRulesResponse>(FIND_RULES_PATH, {
    body: JSON.stringify({
      rule_type_ids: OBSERVABILITY_RULE_TYPE_IDS,
      sort_field: 'name',
      sort_order: 'asc',
      per_page: MAX_RULES,
      fields: ['name', 'tags'],
    }),
    signal,
  });
  return {
    rules: data.map(({ name, tags }) => ({ name, tags, family: 'classic' })),
    isComplete: data.length >= total,
  };
};

const findV2RulesPage = async (
  http: HttpSetup,
  signal: AbortSignal | undefined,
  page: number
): Promise<FindV2RulesResponse> =>
  http.get<FindV2RulesResponse>(ALERTING_V2_RULE_API_PATH, {
    query: {
      filter: 'kind: alert',
      sort_field: 'name',
      sort_order: 'asc',
      per_page: V2_PAGE_SIZE,
      page,
    },
    signal,
  });

const findV2Rules = async (
  http: HttpSetup,
  signal: AbortSignal | undefined
): Promise<RuleCatalog> => {
  const rules: CatalogRule[] = [];
  let total = 0;
  for (let page = 1; rules.length < MAX_RULES; page++) {
    const response = await findV2RulesPage(http, signal, page);
    total = response.total;
    rules.push(
      ...response.items.map(({ metadata: { name, tags } }): CatalogRule => ({
        name,
        tags: tags ?? [],
        family: 'universal',
      }))
    );
    if (rules.length >= response.total || response.items.length < V2_PAGE_SIZE) break;
  }
  return { rules, isComplete: rules.length >= total };
};

const emptyWhenUnavailable = async (
  find: () => Promise<RuleCatalog>,
  unavailableStatuses: number[]
): Promise<RuleCatalog> => {
  try {
    return await find();
  } catch (error) {
    if (unavailableStatuses.includes(getHttpErrorStatus(error) ?? 0)) {
      return { rules: [], isComplete: false };
    }
    throw error;
  }
};

export const useRuleCatalog = (enabled = true) => {
  const { http } = useKibana().services;

  const query = useQuery({
    queryKey: ['nightshift.ruleCatalog'],
    enabled,
    queryFn: async ({ signal }): Promise<RuleCatalog> => {
      const [rules, v2Rules] = await Promise.all([
        emptyWhenUnavailable(() => findRules(http, signal), CLASSIC_UNAVAILABLE_STATUSES),
        emptyWhenUnavailable(() => findV2Rules(http, signal), V2_UNAVAILABLE_STATUSES),
      ]);
      return {
        rules: [...rules.rules, ...v2Rules.rules],
        isComplete: rules.isComplete && v2Rules.isComplete,
      };
    },
  });
  return {
    ...query,
    data: query.data?.rules,
    isComplete: !query.isError && (query.data?.isComplete ?? false),
  };
};
