/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import { AbortError } from '@kbn/kibana-utils-common';
import { BadRequestError } from '@kbn/securitysolution-es-utils';
import type { GapFillStatus } from '@kbn/alerting-plugin/common/constants/gap_status';
import { MAX_RULES_WITH_GAPS_TO_FETCH } from '../../../../../../../common/constants';
import type { PromisePoolOutcome } from '../../../../../../utils/promise_pool';
import { withSecuritySpan } from '../../../../../../utils/with_security_span';
import type { RuleAlertType } from '../../../../rule_schema';
import { findRules } from '../../../logic/search/find_rules';
import { getGapFilteredRuleIds } from '../../../logic/search/get_gap_filtered_rule_ids';

export const MAX_IDS_PER_FETCH = 1000;

/**
 * Returned for rule ids that could not be found while fetching rules for a bulk action.
 */
export class BulkActionRuleNotFoundError extends Error {
  constructor() {
    super('Rule not found');
    this.name = 'BulkActionRuleNotFoundError';
  }
}

/**
 * Resolves the ids of the rules targeted by a bulk action, without loading the rules.
 */
export const fetchRuleIds = async ({
  query,
  ids,
  rulesClient,
  maxRules,
  gapRange,
  gapFillStatuses,
  schedulerId,
}: {
  query: string | undefined;
  ids: string[] | undefined;
  rulesClient: RulesClient;
  maxRules: number;
  gapRange?: { start: string; end: string };
  gapFillStatuses?: GapFillStatus[];
  schedulerId?: string;
}): Promise<string[]> =>
  withSecuritySpan('ruleManagement.fetchRuleIds', async () => {
    if (ids) {
      return ids;
    }

    let ruleIdsWithGaps: string[] | undefined;
    if (gapRange && gapFillStatuses && gapFillStatuses.length > 0) {
      const { ruleIds } = await getGapFilteredRuleIds({
        rulesClient,
        gapRange,
        gapFillStatuses,
        maxRuleIds: MAX_RULES_WITH_GAPS_TO_FETCH,
        filter: query,
        schedulerId,
      });

      if (ruleIds.length === 0) {
        return [];
      }
      ruleIdsWithGaps = ruleIds;
    }

    // Note: alerting's findRules still runs the legacy actions lookup
    // for every SIEM rule here, even though only ids are read
    const { data, total } = await findRules({
      rulesClient,
      perPage: maxRules,
      filter: query,
      page: undefined,
      sortField: undefined,
      sortOrder: undefined,
      fields: ['id'],
      ruleIds: ruleIdsWithGaps,
    });

    if (total > maxRules) {
      throw new BadRequestError(
        `More than ${maxRules} rules matched the filter query. Try to narrow it down.`
      );
    }

    return data.map(({ id }) => id);
  });

/**
 * Resolves the `params.ruleId` of each rule to export, in the same order as `ids`, without loading full rules.
 * Ids that don't resolve to a visible rule are left out.
 */
export const fetchExportRuleIds = async ({
  rulesClient,
  ids,
  abortSignal,
}: {
  rulesClient: RulesClient;
  ids: string[];
  abortSignal: AbortSignal;
}): Promise<string[]> =>
  withSecuritySpan('ruleManagement.fetchExportRuleIds', async () => {
    const ruleIds: string[] = [];
    for (const batch of chunk(ids, MAX_IDS_PER_FETCH)) {
      if (abortSignal.aborted) {
        throw new AbortError('Bulk action was aborted');
      }

      const { data } = await findRules({
        rulesClient,
        perPage: batch.length,
        filter: undefined,
        page: undefined,
        sortField: undefined,
        sortOrder: undefined,
        fields: ['params.ruleId'],
        ruleIds: batch,
      });
      const ruleIdsById = new Map(data.map(({ id, params }) => [id, params.ruleId]));
      for (const id of batch) {
        const ruleId = ruleIdsById.get(id);
        if (ruleId) {
          ruleIds.push(ruleId);
        }
      }
    }
    return ruleIds;
  });

/**
 * Loads full rules for a batch of ids, in the same order as `ids`.
 * Ids that don't resolve to a visible rule are returned as `BulkActionRuleNotFoundError`.
 */
export const fetchRulesByIds = async ({
  rulesClient,
  ids,
}: {
  rulesClient: RulesClient;
  ids: string[];
}): Promise<PromisePoolOutcome<string, RuleAlertType>> =>
  withSecuritySpan(
    { name: 'ruleManagement.fetchRulesByIds', labels: { count: String(ids.length) } },
    async () => {
      // One OR clause per id, so the cap keeps the query within ES max_clause_count
      if (ids.length > MAX_IDS_PER_FETCH) {
        throw new Error(
          `fetchRulesByIds accepts at most ${MAX_IDS_PER_FETCH} ids, received ${ids.length}`
        );
      }

      try {
        const { data } = await findRules({
          rulesClient,
          perPage: ids.length,
          filter: undefined,
          page: undefined,
          sortField: undefined,
          sortOrder: undefined,
          ruleIds: ids,
        });

        const rulesById = new Map(data.map((rule) => [rule.id, rule]));

        return ids.reduce<PromisePoolOutcome<string, RuleAlertType>>(
          (outcome, id) => {
            const rule = rulesById.get(id);
            if (rule) {
              outcome.results.push({ item: id, result: rule });
            } else {
              outcome.errors.push({ item: id, error: new BulkActionRuleNotFoundError() });
            }
            return outcome;
          },
          { results: [], errors: [] }
        );
      } catch (error) {
        // Errors reported per id to keep parity
        return {
          results: [],
          errors: ids.map((id) => ({
            item: id,
            error: new Error(error.message || 'Error resolving the rule'),
          })),
        };
      }
    }
  );
