/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { MAX_INPUTS_COUNT } from '../../risk_score/constants';
import {
  RULE_EVENTS_INDEX,
  type RiskInputsResponse,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';

interface SavedInput {
  id?: string;
  index?: string;
  contribution_score?: number;
}

interface RiskDoc {
  user?: { risk?: { inputs?: SavedInput[] } };
  host?: { risk?: { inputs?: SavedInput[] } };
}

/**
 * The alerts in an entity's latest risk score, from the score document's own inputs, each with the index
 * and ID it names. An alert counts as in the score only when both match, so this reads \`_source\` and
 * not a flattened column, which would pair indices and IDs by position.
 */
export const readLatestRiskInputs = async ({
  esClient,
  spaceId,
  entityName,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  entityName: string;
}): Promise<RiskInputsResponse> => {
  const response = await esClient.search<RiskDoc>({
    index: `risk-score.risk-score-${spaceId}`,
    ignore_unavailable: true,
    size: 1,
    sort: [{ '@timestamp': 'desc' }],
    query: {
      bool: {
        should: [{ term: { 'user.name': entityName } }, { term: { 'host.name': entityName } }],
        minimum_should_match: 1,
      },
    },
    _source: ['user.risk.inputs', 'host.risk.inputs'],
  });
  const doc = response.hits.hits[0]?._source;
  const saved = [...(doc?.user?.risk?.inputs ?? []), ...(doc?.host?.risk?.inputs ?? [])];
  const inputs = saved.flatMap(({ id, index }) => (id && index ? [{ id, index }] : []));
  const contributionOf = new Map(saved.map(({ id, contribution_score: score }) => [id, score]));
  // A policy finding's input names the rule event that won, which a later evaluation replaces. Read those
  // events for the rule and group they belong to.
  const eventIds = inputs.filter(({ index }) => index.includes('rule-events')).map(({ id }) => id);
  const events =
    eventIds.length > 0
      ? await esClient.search<{ rule?: { id?: string }; group_hash?: string }>({
          index: RULE_EVENTS_INDEX,
          ignore_unavailable: true,
          size: eventIds.length,
          query: { ids: { values: eventIds } },
          _source: ['rule.id', 'group_hash'],
        })
      : undefined;
  const findings = (events?.hits.hits ?? []).flatMap((hit) =>
    hit._source?.rule?.id && hit._source.group_hash
      ? [
          {
            ruleId: hit._source.rule.id,
            groupHash: hit._source.group_hash,
            // What the saved input contributed to the score, which is the input's own figure.
            contribution: contributionOf.get(hit._id),
          },
        ]
      : []
  );
  return { inputs, findings, limit: MAX_INPUTS_COUNT };
};
