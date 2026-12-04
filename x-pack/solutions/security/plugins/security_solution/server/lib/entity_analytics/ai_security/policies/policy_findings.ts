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
  key: { rule: string; group: string };
  doc_count: number;
  breached: {
    doc_count: number;
    first: { hits: { hits: Array<{ _source?: { data?: Record<string, unknown> } }> } };
    first_revision: { value: number };
    last_revision: { value: number };
  };
  latest: { hits: { hits: Array<{ _source?: { status?: string } }> } };
}

/**
 * The findings of a space: the distinct actions its policy rules matched. The engine appends a rule
 * event on every evaluation, so a repeat run, or a record exported again, adds events and no
 * action. The read counts an action once per policy, takes the revision of its first match and the
 * source reference of that event, and groups for display on the page.
 *
 * A finding still matches while the latest evaluation of its rule and group is a breach. That is the rule the
 * risk engine reads (finding_risk.ts), so the page and the score agree. A finding whose latest evaluation is
 * a recovery is returned with `stillMatches` false: it stays openable and no count includes it.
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
          filter: [
            { term: { space_id: spaceId } },
            { terms: { status: ['breached', 'recovered'] } },
          ],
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
              { group: { terms: { field: 'group_hash' } } },
            ],
          },
          aggs: {
            breached: {
              filter: { term: { status: 'breached' } },
              aggs: {
                // The newest breach carries the most columns, so a finding first matched by an earlier revision of
                // the query still shows its account and machine. The source record is the same in every one.
                first: {
                  top_hits: {
                    size: 1,
                    sort: [{ 'rule.version': 'desc' }, { '@timestamp': 'desc' }],
                    _source: ['data'],
                  },
                },
                first_revision: { min: { field: 'rule.version' } },
                last_revision: { max: { field: 'rule.version' } },
              },
            },
            // The latest evaluation, which a recovery wins over a breach scheduled at the same time.
            latest: {
              top_hits: {
                size: 1,
                sort: [
                  { scheduled_timestamp: 'desc' },
                  { '@timestamp': 'desc' },
                  { status: 'desc' },
                ],
                _source: ['status'],
              },
            },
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
      const data = bucket.breached.first.hits.hits[0]?._source?.data;
      // A group that only ever recovered has no action to show.
      if (policyId && data) {
        ruleEvents += bucket.breached.doc_count;
        findings.push(
          toFinding({
            policyId,
            spaceId,
            row: data,
            revision: bucket.breached.first_revision.value,
            latestRevision: bucket.breached.last_revision.value,
            evaluations: bucket.breached.doc_count,
            groupHash: bucket.key.group,
            stillMatches: bucket.latest.hits.hits[0]?._source?.status === 'breached',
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
