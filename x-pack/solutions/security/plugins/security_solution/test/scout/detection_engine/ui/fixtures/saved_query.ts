/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient, SavedQueryRule } from '@kbn/scout-security';
import { DEFAULT_SECURITY_SOLUTION_INDEXES } from '@kbn/scout-security';

const SAVED_QUERY_TYPE = 'query';
const SAVED_QUERY_CREATE_PATH = '/internal/saved_query/_create';

/** The saved query id of rules whose saved query was deleted. */
export const MISSING_SAVED_QUERY_ID = 'non-existent';

export const createSavedQuery = async ({
  kbnClient,
  spaceId,
  title,
  query,
}: {
  kbnClient: KbnClient;
  spaceId: string;
  title: string;
  query: string;
}): Promise<string> => {
  const filterKey = 'agent.hostname';
  // The route derives the attributes the saved query type requires, such as the title keyword.
  const { data } = await kbnClient.request<{ id: string }>({
    description: 'create saved query',
    method: 'POST',
    path: `/s/${spaceId}${SAVED_QUERY_CREATE_PATH}`,
    headers: { 'elastic-api-version': '1' },
    body: {
      title,
      description: '',
      query: { query, language: 'kuery' },
      filters: [
        {
          meta: {
            alias: null,
            negate: false,
            disabled: false,
            type: 'phrase',
            key: filterKey,
            params: { query: 'localhost' },
          },
          query: { match_phrase: { [filterKey]: 'localhost' } },
        },
      ],
    },
  });
  const { id } = data;
  return id;
};

export const deleteSavedQueries = async ({
  kbnClient,
  spaceId,
  ids,
}: {
  kbnClient: KbnClient;
  spaceId: string;
  ids: string[];
}): Promise<void> => {
  await Promise.all(
    ids.map((id) => kbnClient.savedObjects.delete({ type: SAVED_QUERY_TYPE, id, space: spaceId }))
  );
};

export const getSavedQueryRuleFixture = ({
  name,
  savedId,
  ruleId,
}: {
  name: string;
  savedId: string;
  ruleId: string;
}): SavedQueryRule => ({
  type: 'saved_query',
  saved_id: savedId,
  index: DEFAULT_SECURITY_SOLUTION_INDEXES,
  enabled: false,
  name,
  description: 'Rule that loads its query from a saved query.',
  rule_id: ruleId,
  risk_score: 21,
  severity: 'low',
  from: '2019-01-01T00:00:00.000Z',
});
