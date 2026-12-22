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
  type JourneySessionSteps,
  type JourneyStep,
} from '../../../common/journeys';
import {
  attributeField,
  BROWSER_TAG_NAME,
  EVENT_USER_ACTION_CLICK,
  PAGE_VIEW_EVENTS,
} from '../../../common/otel_data';
import {
  SOURCE_CSS_SELECTOR_FIELD,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_NAVIGATION_SAME_DOCUMENT_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_URL_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
} from '../../../common/otel_source_fields';
import type { OverviewFilters } from '../../../common/overview_filters';
import { esqlDocumentConditions, esqlFilterEvals } from '../../../common/overview_filters_esql';

/** The columns of a row of `journeyQuery`: one session of the sample. */
export interface JourneySessionRow {
  session: string;
  /**
   * Its step events from the anchor on, or back from it, each packed as `encodeStepEvent` packs it;
   * one value is not a list.
   */
  step_events: string | string[] | null;
  /** Its step events from the anchor on, or back from it, of which `step_events` has the first ones. */
  events: number;
  /** Every session that reached the anchor, the same on every row. */
  matching_sessions: number;
}

/** A row of `journeyStepsQuery`: an encoded step and the sessions that went through it. */
export interface JourneyStepRow {
  step: string;
  sessions: number;
}

/** A row of `stepDetailsQuery`: a click or action step, where it happened and on what. */
export interface StepDetailsRow {
  step: string;
  events: number;
  tag: string | null;
  name: string | null;
  page: string | null;
}

export interface JourneyQueryParams {
  serviceName: string;
  filters?: OverviewFilters;
  /** The index expressions the query reads, remote clusters' included. */
  indices: DigitalExperienceIndices;
}

/** Which events are steps: page views and actions, and clicks when asked for. */
export interface JourneyStepEventsOptions {
  /** Every click as a step; otherwise only a click on the anchor's element, if it is one. */
  includeClicks?: boolean;
  anchor?: JourneyStep;
  /** Only the sessions whose id is below this one: a slice of them (`SessionSlice`). */
  sessionsBelow?: string;
}

/** The `data-otel-action` attribute of a clicked element, which names what the click does. */
const SOURCE_ELEMENT_ACTION_FIELD = attributeField('browser.element.attributes.action');
const SOURCE_TAG_NAME_FIELD = attributeField(BROWSER_TAG_NAME);

/** EDOT Browser's `addAction` events are named after the action with this prefix. */
const ACTION_EVENT_PREFIX = 'action.';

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

const CLICK = `${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(EVENT_USER_ACTION_CLICK)}`;

/** The clicks that are steps: those with a selector, all of them or the anchor's only. */
const clickCondition = ({
  includeClicks,
  anchor,
}: JourneyStepEventsOptions): string | undefined => {
  if (includeClicks) {
    return `(${CLICK} AND ${SOURCE_CSS_SELECTOR_FIELD} IS NOT NULL)`;
  }
  return anchor?.type === 'click'
    ? `(${CLICK} AND ${SOURCE_CSS_SELECTOR_FIELD} == ${escapeStringValue(anchor.key)})`
    : undefined;
};

/** How `journeyQuery` marks a step that is a page load, not an in-app route change. */
export const JOURNEY_PAGE_LOAD = 'load';

/** A step event of a session, as a row of `journeyQuery` packs it. */
export interface StepEvent {
  /** The encoded step. */
  id: string;
  /** When it happened, in epoch milliseconds. */
  at: number;
  /** The page it happened on, as a page step; unset for an event without a URL. */
  page?: string;
  /** Whether it is a page load, not an in-app route change. */
  isLoad: boolean;
}

/**
 * A step event as one value, so the time, the page and the step of an event can never be taken
 * from different events, as separate lists of a session's events could when two share a time: its
 * ISO time, `L` for a page load or `-`, the byte length of its page, `:`, its page and its step.
 */
export const encodeStepEvent = ({ id, at, page = '', isLoad }: StepEvent): string =>
  `${new Date(at).toISOString()}${isLoad ? 'L' : '-'}${Buffer.byteLength(page)}:${page}${id}`;

/** A step event packed by `journeyQuery` (`encodeStepEvent`), `undefined` when it is not one. */
export const decodeStepEvent = (packed: string): StepEvent | undefined => {
  // The time is an ISO date in UTC, which ends with its `Z`.
  const timeEnd = packed.indexOf('Z') + 1;
  const lengthEnd = packed.indexOf(':', timeEnd + 1);
  const at = Date.parse(packed.slice(0, timeEnd));
  const pageBytes = Number(packed.slice(timeEnd + 1, lengthEnd));
  if (timeEnd === 0 || lengthEnd < 0 || Number.isNaN(at) || !Number.isInteger(pageBytes)) {
    return undefined;
  }
  const rest = Buffer.from(packed.slice(lengthEnd + 1));
  const page = rest.subarray(0, pageBytes).toString();
  return {
    id: rest.subarray(pageBytes).toString(),
    at,
    ...(page ? { page } : {}),
    isLoad: packed[timeEnd] === 'L',
  };
};

/**
 * Each step event's step, encoded as `encodeJourneyStep` encodes it, the page it is on and whether
 * it is a page load.
 */
const stepEvals = (): string[] => [
  ...pageStepEvals(),
  `| EVAL event = TO_STRING(${SOURCE_EVENT_NAME_FIELD}),
          page_step = COALESCE(step, ""),
          page_load = CASE(TO_STRING(${SOURCE_NAVIGATION_SAME_DOCUMENT_FIELD}) == "false", ${escapeStringValue(
            JOURNEY_PAGE_LOAD
          )}, "")`,
  `| EVAL step = CASE(
          event IN (${texts(PAGE_VIEW_EVENTS)}), step,
          event == ${escapeStringValue(EVENT_USER_ACTION_CLICK)}, CONCAT("click:", TO_STRING(${SOURCE_CSS_SELECTOR_FIELD})),
          STARTS_WITH(event, ${escapeStringValue(ACTION_EVENT_PREFIX)}), CONCAT("action:", SUBSTRING(event, ${
            ACTION_EVENT_PREFIX.length + 1
          })),
          null
        )`,
];

/**
 * The step events of one application's sessions: its page views, its actions and the clicks of
 * `options`, each with its session, its step and the page it is on, in `filters`.
 */
const stepEvents = (
  { serviceName, filters = {}, indices }: JourneyQueryParams,
  options: JourneyStepEventsOptions
): string[] => {
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  const clicks = clickCondition(options);
  return [
    `FROM ${indices.telemetryLogs}`,
    `| WHERE ${[
      ...applicationConditions({ serviceName }),
      `(${[
        `${SOURCE_EVENT_NAME_FIELD} IN (${texts(PAGE_VIEW_EVENTS)})`,
        `${SOURCE_EVENT_NAME_FIELD} LIKE ${escapeStringValue(`${ACTION_EVENT_PREFIX}*`)}`,
        ...(clicks ? [clicks] : []),
      ].join(' OR ')})`,
      `${SOURCE_SESSION_ID_FIELD} IS NOT NULL`,
      // A range on the source field, so Elasticsearch reads only the slice's events.
      ...(options.sessionsBelow !== undefined
        ? [`${SOURCE_SESSION_ID_FIELD} < ${escapeStringValue(options.sessionsBelow)}`]
        : []),
    ].join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    ...stepEvals(),
    `| WHERE step IS NOT NULL`,
  ];
};

/**
 * Only the sessions with as many step events in the time range as `sessionSteps` says, counted
 * over the whole session before any is left out for coming before or after the anchor.
 */
const ofSessionLength = ({ min, max }: JourneySessionSteps = {}): string[] => {
  const bounds = [
    ...(min !== undefined ? [`session_steps >= ${min}`] : []),
    ...(max !== undefined ? [`session_steps <= ${max}`] : []),
  ];
  return bounds.length > 0
    ? [`| INLINE STATS session_steps = COUNT(*) BY session`, `| WHERE ${bounds.join(' AND ')}`]
    : [];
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

/** Which sessions a journey reads: those of its application that reached its anchor. */
export type JourneySessionsParams = JourneyQueryParams &
  JourneyStepEventsOptions & {
    direction: JourneyDirection;
    sessionSteps?: JourneySessionSteps;
  };

/** A row of `journeySessionsQuery`. */
export interface JourneySessionsRow {
  sessions: number;
}

/**
 * How many sessions `journeyQuery` reads with the same settings: those that reached the anchor, or
 * every session with a step without one.
 */
export const journeySessionsQuery = ({
  direction,
  anchor,
  includeClicks,
  sessionSteps,
  sessionsBelow,
  ...params
}: JourneySessionsParams): ComposerQuery =>
  esql(
    [
      ...stepEvents(params, { includeClicks, anchor, sessionsBelow }),
      ...ofSessionLength(sessionSteps),
      ...fromAnchor(direction, anchor),
      `| STATS sessions = COUNT_DISTINCT(session)`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');

/**
 * One row per session of a sample of the sessions that reached the anchor, with its steps in the
 * journey's direction: from the anchor on, or back from it. The sample is the sessions of the
 * lowest hashes of their ids, so the same data gives the same sample, spread over the period
 * rather than its start or its end.
 */
export const journeyQuery = ({
  direction,
  anchor,
  includeClicks,
  sessionSteps,
  sessionsBelow,
  ...params
}: JourneySessionsParams): ComposerQuery => {
  const order = direction === 'startsWith' ? '"asc"' : '"desc"';
  return esql(
    [
      ...stepEvents(params, { includeClicks, anchor, sessionsBelow }),
      ...ofSessionLength(sessionSteps),
      ...fromAnchor(direction, anchor),
      // One value an event (`encodeStepEvent`), so one list a session.
      `| EVAL step_event = CONCAT(
          TO_STRING(@timestamp),
          CASE(page_load == ${escapeStringValue(JOURNEY_PAGE_LOAD)}, "L", "-"),
          TO_STRING(BYTE_LENGTH(page_step)),
          ":",
          page_step,
          step
        )`,
      `| STATS step_events = TOP(@timestamp, ${JOURNEY_MAX_SESSION_EVENTS}, ${order}, step_event),
          events = COUNT(*) BY session`,
      `| INLINE STATS matching_sessions = COUNT(*)`,
      `| EVAL sample_key = MD5(session)`,
      `| SORT sample_key`,
      `| LIMIT ${JOURNEY_MAX_SESSIONS}`,
      `| KEEP session, step_events, events, matching_sessions`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');
};

/** The steps of the most sessions, clicks included, for the anchor picker. */
export const journeyStepsQuery = ({
  sessionsBelow,
  ...params
}: JourneyQueryParams & Pick<JourneyStepEventsOptions, 'sessionsBelow'>): ComposerQuery =>
  esql(
    [
      ...stepEvents(params, { includeClicks: true, sessionsBelow }),
      `| STATS sessions = COUNT_DISTINCT(session) BY step`,
      `| SORT sessions DESC, step ASC`,
      `| LIMIT ${JOURNEY_STEP_OPTIONS}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');

/** The most rows `stepDetailsQuery` reads: a few per step, as a step can be on several pages. */
const STEP_DETAILS_ROWS = 2000;

/**
 * Where the click and action steps of `steps` happened, and on what: each step's element tag,
 * `data-otel-action` name and page, the most frequent combinations first.
 */
export const stepDetailsQuery = ({
  steps,
  sessionsBelow,
  ...params
}: JourneyQueryParams &
  Pick<JourneyStepEventsOptions, 'sessionsBelow'> & {
    steps: readonly JourneyStep[];
  }): ComposerQuery => {
  const selectors = steps.filter(({ type }) => type === 'click').map(({ key }) => key);
  const actions = steps
    .filter(({ type }) => type === 'action')
    .map(({ key }) => `${ACTION_EVENT_PREFIX}${key}`);
  return esql(
    [
      `FROM ${params.indices.telemetryLogs}`,
      `| WHERE ${[
        ...applicationConditions({ serviceName: params.serviceName }),
        `(${[
          ...(selectors.length > 0
            ? [`(${CLICK} AND ${SOURCE_CSS_SELECTOR_FIELD} IN (${texts(selectors)}))`]
            : []),
          ...(actions.length > 0 ? [`${SOURCE_EVENT_NAME_FIELD} IN (${texts(actions)})`] : []),
        ].join(' OR ')})`,
        ...(sessionsBelow !== undefined
          ? [`${SOURCE_SESSION_ID_FIELD} < ${escapeStringValue(sessionsBelow)}`]
          : []),
      ].join(' AND ')}`,
      ...stepEvals(),
      `| STATS events = COUNT(*) BY step,
          tag = TO_LOWER(TO_STRING(${SOURCE_TAG_NAME_FIELD})),
          name = TO_STRING(${SOURCE_ELEMENT_ACTION_FIELD}),
          page`,
      `| SORT events DESC`,
      `| LIMIT ${STEP_DETAILS_ROWS}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');
};
