/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { escapeStringValue } from '@kbn/esql-utils';
import { applicationConditions } from '../../../common/application_esql';
import type { DigitalExperienceIndices } from '../../../common/indices';
import {
  encodeJourneyStep,
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_MAX_SESSIONS,
  JOURNEY_STEP_OPTIONS,
  type JourneyDirection,
  type JourneyStep,
} from '../../../common/journeys';
import { PAGE_VIEW_EVENTS } from '../../../common/otel_data';
import {
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_URL_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
} from '../../../common/otel_source_fields';
import type { OverviewFilters } from '../../../common/overview_filters';
import { esqlDocumentConditions, esqlFilterEvals } from '../../../common/overview_filters_esql';

/** The columns of a row of `journeyQuery`: one session of the sample. */
export interface JourneySessionRow {
  session: string;
  /** Its encoded steps from the anchor on, or back from it; one value is not a list. */
  steps: string | string[] | null;
  /** When it got to each of `steps`, as ISO dates in the same order. */
  step_times: string | string[] | null;
  /** Its page events from the anchor on, or back from it, of which `steps` has the first ones. */
  events: number;
  /** Every session that reached the anchor, the same on every row. */
  matching_sessions: number;
}

/** A row of `journeyStepsQuery`: an encoded step and the sessions that went through it. */
export interface JourneyStepRow {
  step: string;
  sessions: number;
}

export interface JourneyQueryParams {
  serviceName: string;
  filters?: OverviewFilters;
  /** The index expressions the query reads, remote clusters' included. */
  indices: DigitalExperienceIndices;
}

const texts = (values: readonly string[]): string => values.map(escapeStringValue).join(', ');

/**
 * The ES|QL expression of a page as Top pages names it: the route the app reports, or else the
 * path of its URL (`toPagePath`): the route of a hash route (`#/orders/7`), or the URL without its
 * query string, fragment, scheme and host, `/` when nothing is left. A URL that is empty or `null`
 * is no page.
 */
const PAGE_KEY_EVALS = [
  `page_route = TRIM(TO_STRING(${SOURCE_URL_TEMPLATE_FIELD})), page_url = TRIM(TO_STRING(${SOURCE_URL_FIELD}))`,
  // REPLACE leaves a URL without a hash route as it is, so a changed one had a route.
  `hash_route = REPLACE(page_url, ${escapeStringValue('^[^#]*#(/[^?]*).*$')}, "$1"),
       page_path = REPLACE(REPLACE(REPLACE(page_url, "#.*$", ""), ${escapeStringValue(
         '\\?.*$'
       )}, ""), "^.*?://[^/]*", "")`,
  `page = CASE(
         page_route IS NOT NULL AND page_route != "", page_route,
         page_url IS NULL OR page_url IN ("", "null"), null,
         hash_route != page_url, hash_route,
         page_path == "", "/",
         page_path
       )`,
];

/**
 * Each event's session and the page it is on as a step, encoded as `encodeJourneyStep` encodes it;
 * `null` for an event without a URL.
 */
export const pageStepEvals = (): string[] => [
  ...PAGE_KEY_EVALS.map((expression) => `| EVAL ${expression}`),
  `| EVAL session = TO_STRING(${SOURCE_SESSION_ID_FIELD}), step = CONCAT("page:", page)`,
];

/**
 * The page events of one application's sessions, each with its session and its step, encoded as
 * `encodeJourneyStep` encodes it, in `filters`.
 */
const pageSteps = ({ serviceName, filters = {}, indices }: JourneyQueryParams): string[] => {
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  return [
    `FROM ${indices.telemetryLogs}`,
    `| WHERE ${[
      ...applicationConditions({ serviceName }),
      `${SOURCE_EVENT_NAME_FIELD} IN (${texts(PAGE_VIEW_EVENTS)})`,
      `${SOURCE_SESSION_ID_FIELD} IS NOT NULL`,
    ].join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    ...pageStepEvals(),
    `| WHERE step IS NOT NULL`,
  ];
};

/**
 * For a journey that starts with the anchor, each session's events from its first time at the
 * anchor on; for one that ends with it, those up to its last time there. Without an anchor, every
 * event, from the session's entry or back from its exit.
 */
const fromAnchor = (direction: JourneyDirection, anchor: JourneyStep | undefined): string[] => {
  if (!anchor) {
    return [];
  }
  const startsWith = direction === 'startsWith';
  return [
    `| INLINE STATS anchor_at = ${startsWith ? 'MIN' : 'MAX'}(@timestamp) WHERE step == ${escapeStringValue(
      encodeJourneyStep(anchor)
    )} BY session`,
    // A session that never reached the anchor has no `anchor_at`, so it matches neither.
    `| WHERE @timestamp ${startsWith ? '>=' : '<='} anchor_at`,
  ];
};

/**
 * One row per session of a sample of the sessions that reached the anchor, with its steps in the
 * journey's direction: from the anchor on, or back from it. The sample is the sessions of the
 * lowest hashes of their ids, so the same data gives the same sample, spread over the period
 * rather than its start or its end.
 */
export const journeyQuery = ({
  direction,
  anchor,
  ...params
}: JourneyQueryParams & {
  direction: JourneyDirection;
  /** From the session's entry, or back from its exit, when unset. */
  anchor?: JourneyStep;
}): ComposerQuery => {
  const order = direction === 'startsWith' ? '"asc"' : '"desc"';
  return esql(
    [
      ...pageSteps(params),
      ...fromAnchor(direction, anchor),
      `| STATS steps = TOP(@timestamp, ${JOURNEY_MAX_SESSION_EVENTS}, ${order}, step),
          step_times = TOP(@timestamp, ${JOURNEY_MAX_SESSION_EVENTS}, ${order}),
          events = COUNT(*) BY session`,
      `| INLINE STATS matching_sessions = COUNT(*)`,
      `| EVAL sample_key = MD5(session)`,
      `| SORT sample_key`,
      `| LIMIT ${JOURNEY_MAX_SESSIONS}`,
      `| KEEP session, steps, step_times, events, matching_sessions`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');
};

/** The steps of the most sessions, for the anchor picker. */
export const journeyStepsQuery = (params: JourneyQueryParams): ComposerQuery =>
  esql(
    [
      ...pageSteps(params),
      `| STATS sessions = COUNT_DISTINCT(session) BY step`,
      `| SORT sessions DESC, step ASC`,
      `| LIMIT ${JOURNEY_STEP_OPTIONS}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');
