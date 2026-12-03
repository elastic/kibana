/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import {
  AI_POLICIES,
  getPolicyIdFromRuleId,
  getPolicyRuleId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import {
  RULE_EVENTS_INDEX,
  type PolicyFinding,
  type PolicyFindingsResponse,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { toFinding } from './rows';

const PAGE = 500;
const MAX_PAGES = 10;

interface Bucket {
  key: { rule: string; action: string };
  doc_count: number;
  first: { hits: { hits: Array<{ _source?: { data?: Record<string, unknown> } }> } };
  first_revision: { value: number };
  last_revision: { value: number };
}

/**
 * The findings of a space: the distinct actions its policy rules matched. The engine appends a rule
 * event on every evaluation, so a repeat run, or a record exported again, adds events and no
 * action. The read counts an action once per policy, takes the revision of its first match and the
 * source reference of that event, and groups for display on the page.
 */
export const readPolicyFindings = async ({
  esClient,
  spaceId,
  since = {},
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  /**
   * When each policy's rule was created, by rule ID. `.rule-events` keeps a deleted rule's events, so a rule
   * that was deleted and created again starts with none of the earlier rule's findings.
   */
  since?: Readonly<Record<string, string>>;
}): Promise<PolicyFindingsResponse> => {
  const findings: PolicyFinding[] = [];
  let ruleEvents = 0;
  let after: Record<string, string> | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await esClient.search({
      index: RULE_EVENTS_INDEX,
      size: 0,
      ignore_unavailable: true,
      query: {
        bool: {
          filter: [{ term: { space_id: spaceId } }, { term: { status: 'breached' } }],
          should: AI_POLICIES.map(({ id }) => {
            const ruleId = getPolicyRuleId(id, spaceId);
            return {
              bool: {
                filter: [
                  { term: { 'rule.id': ruleId } },
                  ...(since[ruleId] ? [{ range: { '@timestamp': { gte: since[ruleId] } } }] : []),
                ],
              },
            };
          }),
          minimum_should_match: 1,
        },
      },
      aggs: {
        actions: {
          composite: {
            size: PAGE,
            ...(after && { after }),
            sources: [
              { rule: { terms: { field: 'rule.id' } } },
              { action: { terms: { field: 'data.action_key' } } },
            ],
          },
          aggs: {
            first: {
              top_hits: {
                size: 1,
                sort: [{ 'rule.version': 'asc' }, { '@timestamp': 'asc' }],
                _source: ['data'],
              },
            },
            first_revision: { min: { field: 'rule.version' } },
            last_revision: { max: { field: 'rule.version' } },
          },
        },
      },
    });
    const actions = (
      response.aggregations as unknown as {
        actions?: { buckets: Bucket[]; after_key?: Record<string, string> };
      }
    )?.actions;
    if (!actions) break;
    for (const bucket of actions.buckets) {
      const policyId = getPolicyIdFromRuleId(bucket.key.rule, spaceId);
      const data = bucket.first.hits.hits[0]?._source?.data;
      if (policyId && data) {
        ruleEvents += bucket.doc_count;
        findings.push(
          toFinding({
            policyId,
            spaceId,
            row: data,
            revision: bucket.first_revision.value,
            latestRevision: bucket.last_revision.value,
            evaluations: bucket.doc_count,
          })
        );
      }
    }
    if (!actions.after_key || actions.buckets.length < PAGE) break;
    after = actions.after_key;
  }
  return {
    findings: findings.sort((a, b) => (b.time ?? '').localeCompare(a.time ?? '')),
    ruleEvents,
  };
};
