/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import {
  buildPolicyPreviewQuery,
  getPolicy,
  normalisePolicyValues,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type {
  PolicyEvaluation,
  PolicyPreviewAction,
  PolicyPreviewResponse,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { toPreviewAction } from './rows';

const ROW_CAP = 2000;
const ACTIONS_PER_EVALUATION = 100;
const EVALUATIONS: readonly PolicyEvaluation[] = ['match', 'approved', 'cannot_evaluate'];

/**
 * What a policy would do with the approved values, over the window the rule reads, before it is
 * published. It runs the policy's own source query, and counts distinct actions, so a record
 * exported again counts once, as the findings do.
 */
export const previewPolicy = async ({
  esClient,
  spaceId,
  policyId,
  approved,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  policyId: string;
  approved: readonly string[];
}): Promise<PolicyPreviewResponse> => {
  const policy = getPolicy(policyId);
  if (!policy) throw new Error(`Unknown policy ${policyId}`);
  const query = buildPolicyPreviewQuery(
    policy.id,
    spaceId,
    normalisePolicyValues(policy.valueKind, approved),
    ROW_CAP
  );
  let columns: Array<{ name: string }> = [];
  let values: unknown[][] = [];
  try {
    ({ columns, values } = (await esClient.esql.query({ query })) as unknown as {
      columns: Array<{ name: string }>;
      values: unknown[][];
    });
  } catch (error) {
    if (!/Unknown index|index_not_found/.test(String((error as Error).message))) throw error;
  }
  const rows = values.map((row) =>
    Object.fromEntries(columns.map(({ name }, i) => [name, row[i]]))
  );
  const seen = new Set<string>();
  const distinct: PolicyPreviewAction[] = [];
  for (const row of rows) {
    const action = toPreviewAction(row);
    const key = `${action.evaluation}|${action.actionKey}`;
    if (!seen.has(key)) {
      seen.add(key);
      distinct.push(action);
    }
  }
  const counts = Object.fromEntries(
    EVALUATIONS.map((evaluation) => [
      evaluation,
      distinct.filter((action) => action.evaluation === evaluation).length,
    ])
  ) as Record<PolicyEvaluation, number>;
  return {
    counts,
    actions: EVALUATIONS.flatMap((evaluation) =>
      distinct.filter((action) => action.evaluation === evaluation).slice(0, ACTIONS_PER_EVALUATION)
    ),
    truncated: rows.length >= ROW_CAP,
  };
};
