/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { escapeStringValue } from '@kbn/esql-utils';
import { identityEvals } from '../../../common/analysis/identity';
import { hashSliceCondition, type SessionSlice } from '../../../common/analysis/sampling';
import { applicationConditions } from '../../../common/application_esql';
import {
  effectiveFunnelScope,
  type FunnelDefinition,
  type FunnelStepCondition,
  type FunnelStepDefinition,
  type FunnelStepMatch,
} from '../../../common/funnels';
import type { DigitalExperienceIndices } from '../../../common/indices';
import { EVENT_USER_ACTION_CLICK, PAGE_VIEW_EVENTS } from '../../../common/otel_data';
import {
  SOURCE_CSS_SELECTOR_FIELD,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import type { OverviewFilters } from '../../../common/overview_filters';
import { esqlDocumentConditions, esqlFilterEvals } from '../../../common/overview_filters_esql';
import { pageStepEvals } from '../journeys/journey_queries';

/** EDOT Browser's `addAction` events are named after the action with this prefix. */
const ACTION_EVENT_PREFIX = 'action.';

/** The columns of the row of `funnelQuery`, by step: how many reached it, and how long it took. */
type FunnelColumn = 'reached' | 'sessions' | 'median' | 'p90';

export const funnelColumn = (column: FunnelColumn, step: number): string => `${column}_${step + 1}`;

/** How many of the counted identities are of each kind (`identity_kind`). */
export const FUNNEL_IDENTITY_KINDS = ['user', 'anonymous', 'session', 'attribute'] as const;

export const funnelIdentityColumn = (kind: (typeof FUNNEL_IDENTITY_KINDS)[number]): string =>
  `identities_${kind}`;

/** The one row `funnelQuery` returns: a count or a duration per step and column, or null. */
export type FunnelRow = Record<string, number | null>;

export interface FunnelQueryParams {
  serviceName: string;
  filters?: OverviewFilters;
  indices: DigitalExperienceIndices;
  definition: FunnelDefinition;
  /** Reads only the identities that hash into it (`hashSliceCondition`), not every one. */
  slice?: SessionSlice;
}

const lit = (value: string): string => escapeStringValue(value);

/** A stored field, each part of it quoted, as an attribute key can hold `-`. */
const quotedField = (field: string): string =>
  field
    .split('.')
    .map((part) => `\`${part}\``)
    .join('.');

const PAGE_VIEW = `${SOURCE_EVENT_NAME_FIELD} IN (${PAGE_VIEW_EVENTS.map(lit).join(', ')})`;
const CLICK = `${SOURCE_EVENT_NAME_FIELD} == ${lit(EVENT_USER_ACTION_CLICK)}`;

/** `field` equal to `value`, or like it as a pattern. */
const comparison = (field: string, value: string, mode: FunnelStepMatch['mode']): string =>
  mode === 'wildcard' ? `${field} LIKE ${lit(value)}` : `${field} == ${lit(value)}`;

/**
 * The events of a match that Elasticsearch finds by their stored fields: the page views for a
 * page, whose route needs the URL to be parsed first, a click by its selector, an action by its
 * event name.
 */
const sourceCondition = ({ step: { type, key }, mode }: FunnelStepMatch): string => {
  switch (type) {
    case 'click':
      return `(${CLICK} AND ${comparison(SOURCE_CSS_SELECTOR_FIELD, key, mode)})`;
    case 'action':
      return comparison(SOURCE_EVENT_NAME_FIELD, `${ACTION_EVENT_PREFIX}${key}`, mode);
    default:
      return `(${PAGE_VIEW})`;
  }
};

/** The events of a match: the source condition, and for a page its route, as Top pages names it. */
const matchCondition = (match: FunnelStepMatch): string =>
  match.step.type === 'page'
    ? `(${PAGE_VIEW} AND ${comparison('page', match.step.key, match.mode)})`
    : sourceCondition(match);

/** `value` with the characters of a pattern taken literally, to look for it inside a text. */
const literalPattern = (value: string): string => value.replace(/[\\*?]/g, '\\$&');

const conditionOf = ({ field, operator, value }: FunnelStepCondition): string => {
  const column = quotedField(field);
  switch (operator) {
    case 'exists':
      return `${column} IS NOT NULL`;
    case 'is':
      return `TO_STRING(${column}) == ${lit(String(value))}`;
    case 'isNot':
      return `(${column} IS NULL OR TO_STRING(${column}) != ${lit(String(value))})`;
    case 'contains':
      return `TO_STRING(${column}) LIKE ${lit(`*${literalPattern(String(value))}*`)}`;
    case 'gt':
      return `TO_DOUBLE(${column}) > ${Number(value)}`;
    case 'lt':
      return `TO_DOUBLE(${column}) < ${Number(value)}`;
  }
};

/** The condition of a step on an event: its match and each of its conditions. */
const stepCondition = ({ matches, conditions = [] }: FunnelStepDefinition): string =>
  [matchCondition(matches[0]), ...conditions.map(conditionOf)].join(' AND ');

/**
 * Each event's `identity` and `identity_kind`. A person is counted from the events of a session
 * that name them, not only from those that do, so that a session that signs in part-way through is
 * one person's.
 */
const identityLines = ({ countBy }: FunnelDefinition): string[] => {
  switch (countBy.type) {
    case 'session':
      return [`| EVAL identity = session, identity_kind = "session"`];
    case 'attribute':
      return [
        `| EVAL identity = TO_STRING(${quotedField(countBy.field)}), identity_kind = "attribute"`,
        `| WHERE identity IS NOT NULL`,
      ];
    default:
      return [
        ...identityEvals(),
        `| INLINE STATS session_user = MAX(identity_user) BY session`,
        `| EVAL identity_kind = CASE(
            session_user IS NOT NULL, "user",
            identity_anonymous IS NOT NULL, "anonymous",
            "session"
          ),
          identity = COALESCE(session_user, identity_anonymous, session)`,
      ];
  }
};

/**
 * The events a funnel reads, each with its `session`, `identity` and `identity_kind`: the
 * application's events that can be a step, filtered, and when reading a `slice` only those of the
 * identities in it. A count of sessions slices on the session id, which is random and so an index
 * lookup; a person or an attribute value is sliced by the hash of the identity, which is known only
 * once the events of a session have been read.
 */
const eventLines = ({
  serviceName,
  filters = {},
  indices,
  definition,
  slice,
}: FunnelQueryParams): string[] => {
  const { steps } = definition;
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  const hasPage = steps.some(({ matches }) => matches[0].step.type === 'page');
  const sliceBySession = slice !== undefined && definition.countBy.type === 'session';

  return [
    `FROM ${indices.telemetryLogs}`,
    `| WHERE ${[
      ...applicationConditions({ serviceName }),
      `${SOURCE_SESSION_ID_FIELD} IS NOT NULL`,
      ...(sliceBySession ? [`${SOURCE_SESSION_ID_FIELD} < ${lit(slice.below)}`] : []),
      `(${steps.map(({ matches }) => sourceCondition(matches[0])).join(' OR ')})`,
    ].join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    ...(hasPage ? pageStepEvals() : []),
    `| EVAL session = TO_STRING(${SOURCE_SESSION_ID_FIELD})`,
    ...identityLines(definition),
    ...(slice && !sliceBySession ? [`| WHERE ${hashSliceCondition('identity', slice)}`] : []),
  ];
};

/**
 * One row with how many identities the funnel's events have (`identities`): what a read judges
 * whether to take a slice by, from the events of a slice of them.
 */
export const funnelProbeQuery = (params: FunnelQueryParams): ComposerQuery =>
  esql(
    [...eventLines(params), `| STATS identities = COUNT_DISTINCT(identity)`].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');

/**
 * One row for the whole funnel: per step, how many identities and sessions reached it, in order and
 * within the window, and how long they took from the step before (`funnelColumn`), and how many of
 * the identities that reached the first step are of each kind (`funnelIdentityColumn`).
 *
 * Each event is marked with the steps it matches. Per partition (an identity, or a session when the
 * steps have to be in one), the first time it reached the first step is the first such event, and
 * the first time it reached each later step is the first matching event at or after the time it
 * reached the one before, and within the window of the first step or of the one before. The
 * partitions are then counted.
 */
export const funnelQuery = (params: FunnelQueryParams): ComposerQuery => {
  const { definition } = params;
  const { steps, window } = definition;
  const partition = effectiveFunnelScope(definition) === 'withinSession' ? 'session' : 'identity';
  const span = `${window.value} ${window.unit}`;
  const indexes = steps.map((_, index) => index + 1);

  const chain = indexes.slice(1).flatMap((k) => {
    const anchor = window.anchor === 'firstStep' ? 't1' : `t${k - 1}`;
    return [
      `| EVAL e${k} = m${k} AND t${k - 1} IS NOT NULL AND @timestamp >= t${k - 1} AND @timestamp <= ${anchor} + ${span}`,
      `| INLINE STATS t${k} = MIN(@timestamp) WHERE e${k} BY part`,
    ];
  });

  const identityCounts = FUNNEL_IDENTITY_KINDS.map(
    (kind) =>
      `${funnelIdentityColumn(kind)} = COUNT_DISTINCT(identity) WHERE t1 IS NOT NULL AND identity_kind == ${lit(kind)}`
  );

  return esql(
    [
      ...eventLines(params),
      `| EVAL part = ${partition}, ${steps
        .map((step, index) => `m${index + 1} = ${stepCondition(step)}`)
        .join(', ')}`,
      `| EVAL e1 = m1`,
      `| INLINE STATS t1 = MIN(@timestamp) WHERE e1 BY part`,
      ...chain,
      `| STATS ${[
        ...indexes.map((k) => `t${k} = MAX(t${k})`),
        ...indexes.map(
          (k) => `${funnelColumn('sessions', k - 1)} = COUNT_DISTINCT(session) WHERE e${k}`
        ),
      ].join(', ')} BY part, identity, identity_kind`,
      `| EVAL ${indexes
        .slice(1)
        .map((k) => `d${k} = DATE_DIFF("milliseconds", t${k - 1}, t${k})`)
        .join(', ')}`,
      `| STATS ${[
        ...indexes.map(
          (k) =>
            `${funnelColumn('reached', k - 1)} = COUNT_DISTINCT(identity) WHERE t${k} IS NOT NULL`
        ),
        ...indexes.map(
          (k) => `${funnelColumn('sessions', k - 1)} = SUM(${funnelColumn('sessions', k - 1)})`
        ),
        ...indexes
          .slice(1)
          .flatMap((k) => [
            `${funnelColumn('median', k - 1)} = MEDIAN(d${k})`,
            `${funnelColumn('p90', k - 1)} = PERCENTILE(d${k}, 90)`,
          ]),
        ...identityCounts,
      ].join(', ')}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');
};
