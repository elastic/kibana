/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { assertEsqlInterpolatableIds, escapeEsqlStringLiteral } from './esql_literals';

/**
 * Rule events as a second source of risk inputs, beside alerts.
 *
 * The caller supplies a list of rules to read, each by its ID and the time it was created, and nothing
 * else about them. A rule's event carries the entities it names in the fields the Entity Store's
 * definitions read (`user.email`, `event.module`, `host.id`) inside its `data`, and a numeric `risk_score`.
 * The query below applies the Store's own entity ID expression to those fields. An event with no
 * `risk_score`, or no entity, is not an input.
 */
export interface FindingRiskRule {
  readonly ruleId: string;
  readonly createdAt: string;
}

export interface FindingRiskScope {
  readonly spaceId: string;
  readonly rules: readonly FindingRiskRule[];
  /** The risk window: an input counts while the action it names happened inside it. */
  readonly start: string;
  readonly end: string;
  /** Events after this wait for the next run. */
  readonly asOf: string;
  /** The space has no alerts index, so the rows come from the rule events alone. */
  readonly findingsOnly?: boolean;
}

/** The index of every Universal Alerting rule event. It is shared by every space, so reads filter on the space. */
export const RULE_EVENTS_INDEX = '.rule-events';

const literal = (value: string) => `"${escapeEsqlStringLiteral(value)}"`;

/** The rows the shared risk query unions with the alert rows: one per finding that still matches. */
export const getFindingRowsESQL = ({
  scope,
  fieldEvalsClause,
  euidEvalClause,
  containsIdFilter,
  extraFilter,
}: {
  scope: FindingRiskScope;
  fieldEvalsClause: string;
  euidEvalClause: string;
  containsIdFilter: string;
  /** A condition on `entity_id` to apply once it is computed, such as a page's bounds. */
  extraFilter?: string;
}): string => {
  const { spaceId, rules, start, end, asOf } = scope;
  assertEsqlInterpolatableIds([
    spaceId,
    start,
    end,
    asOf,
    ...rules.flatMap(({ ruleId, createdAt }) => [ruleId, createdAt]),
  ]);
  // Each rule is read from the time it was created, so a deleted rule's events are not read again.
  const ruleScope = rules
    .map(
      ({ ruleId, createdAt }) =>
        `(rule.id == ${literal(ruleId)} AND @timestamp >= TO_DATETIME(${literal(createdAt)}))`
    )
    .join(' OR ');
  return `FROM ${RULE_EVENTS_INDEX} METADATA _index, _id
      | WHERE space_id == ${literal(spaceId)} AND (${ruleScope})
          AND @timestamp <= TO_DATETIME(${literal(asOf)})
          AND status IN ("breached", "recovered")
      | EVAL ord = CONCAT(TO_STRING(TO_LONG(scheduled_timestamp)), "|", TO_STRING(TO_LONG(@timestamp)), "|", CASE(status == "recovered","1","0"), "|", _id)
      | INLINE STATS winner = TOP(ord, 1, "desc") BY space_id, rule.id, group_hash
      | WHERE ord == winner AND status == "breached"
      | EVAL time = TO_DATETIME(TO_LONG(data.@timestamp)),
             event.module = data.event.module, user.email = data.user.email, host.id = data.host.id,
             kibana.alert.risk_score = TO_DOUBLE(data.risk_score)
      | WHERE time >= TO_DATETIME(${literal(start)}) AND time <= TO_DATETIME(${literal(end)})
          AND kibana.alert.risk_score IS NOT NULL
          AND (${containsIdFilter})
      ${fieldEvalsClause}
      ${euidEvalClause}
      | WHERE entity_id IS NOT NULL${extraFilter ? ` AND ${extraFilter}` : ''}
      | EVAL kibana.alert.rule.name = rule.id, kibana.alert.rule.uuid = rule.id,
             kibana.alert.uuid = _id, event.kind = "policy_finding"
      | KEEP entity_id, time, _index, kibana.alert.risk_score, kibana.alert.rule.name,
             kibana.alert.rule.uuid, kibana.alert.uuid, event.kind`;
};

/**
 * The request filter that scopes each source to its own rows: the alerts index with the configured
 * alert filters, and the rule events of the listed rules in this space.
 */
export const getFindingRequestFilter = ({
  scope,
  alertsIndex,
  alertFilters,
}: {
  scope: FindingRiskScope;
  alertsIndex: string;
  alertFilters: QueryDslQueryContainer[];
}): QueryDslQueryContainer => ({
  bool: {
    minimum_should_match: 1,
    should: [
      ...(scope.findingsOnly
        ? []
        : [{ bool: { filter: [{ term: { _index: alertsIndex } }, ...alertFilters] } }]),
      {
        bool: {
          filter: [
            { term: { _index: RULE_EVENTS_INDEX } },
            { term: { space_id: scope.spaceId } },
            { terms: { 'rule.id': scope.rules.map(({ ruleId }) => ruleId) } },
          ],
        },
      },
    ],
  },
});
