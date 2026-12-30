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
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_MAX_SESSIONS,
  JOURNEY_STEP_OPTIONS,
  type JourneyDirection,
  type JourneySessionSteps,
} from '../../../common/journeys';
import { encodeJourneyStep, type JourneyStep } from '../../../common/analysis/step';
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
  SOURCE_USER_ACTION_NAME_FIELD,
  SOURCE_USER_ACTION_NAME_SOURCE_FIELD,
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
  /** Where `name` comes from; null for data that predates click names. */
  name_source: string | null;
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
  /** Only these sessions: a sample picked beforehand (`journeyPickQuery`). */
  sessionIds?: readonly string[];
  /** Only the events of steps of this kind, which Elasticsearch finds by their event name. */
  kind?: JourneyStep['type'];
}

/** Which sessions a query reads: a sample of them by their ids, a slice of them, or all of them. */
export type SessionScope = Pick<JourneyStepEventsOptions, 'sessionIds' | 'sessionsBelow'>;

/**
 * The conditions of a `SessionScope`, on the source field, so Elasticsearch looks the sessions up
 * in its index and reads no other session's events.
 */
const sessionScopeConditions = ({ sessionIds, sessionsBelow }: SessionScope): string[] => [
  ...(sessionIds !== undefined
    ? [sessionIds.length > 0 ? `${SOURCE_SESSION_ID_FIELD} IN (${texts(sessionIds)})` : 'false']
    : []),
  ...(sessionsBelow !== undefined
    ? [`${SOURCE_SESSION_ID_FIELD} < ${escapeStringValue(sessionsBelow)}`]
    : []),
];

/**
 * The `data-otel-action` attribute of a clicked element, which names what the click does. EDOT
 * Browser exports every `data-otel-*` attribute of the element, so data that predates its click
 * names has this one.
 */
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

const PAGE_VIEW_CONDITION = `${SOURCE_EVENT_NAME_FIELD} IN (${texts(PAGE_VIEW_EVENTS)})`;
const ACTION_CONDITION = `${SOURCE_EVENT_NAME_FIELD} LIKE ${escapeStringValue(`${ACTION_EVENT_PREFIX}*`)}`;

/**
 * Each click or action event's session and step. A page is not read, which takes parsing the URL
 * of every event.
 */
const nonPageStepEvals = (kind: 'click' | 'action'): string[] => [
  `| EVAL session = TO_STRING(${SOURCE_SESSION_ID_FIELD}), step = ${
    kind === 'click'
      ? `CONCAT("click:", TO_STRING(${SOURCE_CSS_SELECTOR_FIELD}))`
      : `CONCAT("action:", SUBSTRING(TO_STRING(${SOURCE_EVENT_NAME_FIELD}), ${
          ACTION_EVENT_PREFIX.length + 1
        }))`
  }`,
];

/**
 * The step events of one application's sessions: its page views, its actions and the clicks of
 * `options`, each with its session, its step and the page it is on, in `filters`. For one `kind`
 * of step, only the events of that kind are read.
 */
const stepEvents = (
  { serviceName, filters = {}, indices }: JourneyQueryParams,
  options: JourneyStepEventsOptions
): string[] => {
  const { kind } = options;
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  const clicks = clickCondition(options);
  const kindConditions = {
    page: [PAGE_VIEW_CONDITION],
    click: [`(${CLICK} AND ${SOURCE_CSS_SELECTOR_FIELD} IS NOT NULL)`],
    action: [ACTION_CONDITION],
  };
  return [
    `FROM ${indices.telemetryLogs}`,
    `| WHERE ${[
      ...applicationConditions({ serviceName }),
      `(${(kind
        ? kindConditions[kind]
        : [PAGE_VIEW_CONDITION, ACTION_CONDITION, ...(clicks ? [clicks] : [])]
      ).join(' OR ')})`,
      `${SOURCE_SESSION_ID_FIELD} IS NOT NULL`,
      ...sessionScopeConditions(options),
    ].join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    ...(kind === 'click' || kind === 'action' ? nonPageStepEvals(kind) : stepEvals()),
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

/** A page view that names a page: with a route, or with a URL to name it by (`PAGE_KEY_EVALS`). */
const PAGE_VIEW_WITH_PAGE = `(${SOURCE_EVENT_NAME_FIELD} IN (${texts(PAGE_VIEW_EVENTS)}) AND ((${SOURCE_URL_TEMPLATE_FIELD} IS NOT NULL AND ${SOURCE_URL_TEMPLATE_FIELD} != "") OR (${SOURCE_URL_FIELD} IS NOT NULL AND ${SOURCE_URL_FIELD} NOT IN ("", "null"))))`;

/**
 * The events of the anchor, by the fields that hold it as they are, which Elasticsearch looks up in
 * its index: a click by its selector, an action by its event's name, and a page by its route. A
 * page without a route is named by its URL's path, which takes parsing every URL, so a page is
 * found this way only when every page view of the range has a route (`routelessPageViewsQuery`).
 */
const anchorEventCondition = ({ type, key }: JourneyStep): string => {
  switch (type) {
    case 'click':
      return `(${CLICK} AND ${SOURCE_CSS_SELECTOR_FIELD} == ${escapeStringValue(key)})`;
    case 'action':
      return `${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(`${ACTION_EVENT_PREFIX}${key}`)}`;
    default:
      return `(${SOURCE_EVENT_NAME_FIELD} IN (${texts(PAGE_VIEW_EVENTS)}) AND ${SOURCE_URL_TEMPLATE_FIELD} == ${escapeStringValue(key)})`;
  }
};

/** A row of `journeyPickQuery`: how many sessions a journey has, and the ids of its sample. */
export interface JourneyPickRow {
  sessions: number;
  ids: string | string[] | null;
}

/**
 * Every session a journey has, counted, and the `JOURNEY_MAX_SESSIONS` of them with the lowest ids
 * as its sample, from the fields of the events as they are: no step is named and no event packed,
 * which is what makes reading every session's steps slow. Only the anchor's events are read
 * (`anchorEventCondition`), unless the sessions' length is bounded, which counts all their steps,
 * or there is no anchor. Session ids are random, so the lowest are a random sample.
 */
export const journeyPickQuery = ({
  anchor,
  includeClicks,
  sessionSteps = {},
  serviceName,
  filters = {},
  indices,
}: JourneyQueryParams &
  Pick<JourneyStepEventsOptions, 'anchor' | 'includeClicks'> & {
    sessionSteps?: JourneySessionSteps;
  }): ComposerQuery => {
  const { min, max } = sessionSteps;
  const countsSteps = min !== undefined || max !== undefined;
  const anchorCondition = anchor && anchorEventCondition(anchor);
  const clicks = clickCondition({ includeClicks, anchor });
  const stepCondition = `(${[
    PAGE_VIEW_WITH_PAGE,
    `${SOURCE_EVENT_NAME_FIELD} LIKE ${escapeStringValue(`${ACTION_EVENT_PREFIX}*`)}`,
    ...(clicks ? [clicks] : []),
  ].join(' OR ')})`;
  const readsSteps = countsSteps || anchorCondition === undefined;
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  const sessionStats = [
    ...(countsSteps ? ['steps = COUNT(*)'] : []),
    ...(readsSteps && anchorCondition ? [`anchor_events = COUNT(*) WHERE ${anchorCondition}`] : []),
  ];
  const sessionConditions = [
    ...(readsSteps && anchorCondition ? ['anchor_events > 0'] : []),
    ...(min !== undefined ? [`steps >= ${min}`] : []),
    ...(max !== undefined ? [`steps <= ${max}`] : []),
  ];
  return esql(
    [
      `FROM ${indices.telemetryLogs}`,
      `| WHERE ${[
        ...applicationConditions({ serviceName }),
        `${SOURCE_SESSION_ID_FIELD} IS NOT NULL`,
        readsSteps ? stepCondition : anchorCondition,
      ].join(' AND ')}`,
      ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
      ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
      `| STATS ${sessionStats.length > 0 ? `${sessionStats.join(', ')} ` : ''}BY session = ${SOURCE_SESSION_ID_FIELD}`,
      ...(sessionConditions.length > 0 ? [`| WHERE ${sessionConditions.join(' AND ')}`] : []),
      `| STATS sessions = COUNT(*), ids = TOP(session, ${JOURNEY_MAX_SESSIONS}, "asc")`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');
};

/**
 * A page view of the application that has a URL and no route, if there is one: its page is named
 * by its URL's path, which `journeyPickQuery` can't find a page anchor by.
 */
export const routelessPageViewsQuery = ({
  serviceName,
  indices,
}: Pick<JourneyQueryParams, 'serviceName' | 'indices'>): ComposerQuery =>
  esql(
    [
      `FROM ${indices.telemetryLogs}`,
      `| WHERE ${[
        ...applicationConditions({ serviceName }),
        `${SOURCE_SESSION_ID_FIELD} IS NOT NULL`,
        `${SOURCE_EVENT_NAME_FIELD} IN (${texts(PAGE_VIEW_EVENTS)})`,
        `(${SOURCE_URL_TEMPLATE_FIELD} IS NULL OR ${SOURCE_URL_TEMPLATE_FIELD} == "")`,
        `${SOURCE_URL_FIELD} IS NOT NULL`,
        `${SOURCE_URL_FIELD} NOT IN ("", "null")`,
      ].join(' AND ')}`,
      `| KEEP @timestamp`,
      `| LIMIT 1`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');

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
  sessionIds,
  ...params
}: JourneySessionsParams): ComposerQuery => {
  const order = direction === 'startsWith' ? '"asc"' : '"desc"';
  return esql(
    [
      ...stepEvents(params, { includeClicks, anchor, sessionsBelow, sessionIds }),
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

/**
 * The steps of the most sessions, clicks included, for the anchor picker. With a `type`, only the
 * steps of that kind are ranked, so that a kind with few steps is not crowded out by the others;
 * `limit` bounds how many are returned.
 */
export const journeyStepsQuery = ({
  sessionsBelow,
  type,
  limit = JOURNEY_STEP_OPTIONS,
  ...params
}: JourneyQueryParams &
  Pick<JourneyStepEventsOptions, 'sessionsBelow'> & {
    type?: JourneyStep['type'];
    limit?: number;
  }): ComposerQuery =>
  esql(
    [
      ...stepEvents(params, { includeClicks: true, sessionsBelow, kind: type }),
      `| STATS sessions = COUNT_DISTINCT(session) BY step`,
      `| SORT sessions DESC, step ASC`,
      `| LIMIT ${limit}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');

/** The most rows `stepDetailsQuery` reads: a few per step, as a step can be on several pages. */
const STEP_DETAILS_ROWS = 2000;

/**
 * Where the click and action steps of `steps` happened, and on what: each step's element tag,
 * readable name and where it comes from, and page: the most frequent combination of each step. A
 * click's name is the one EDOT Browser gives it, or else its `data-otel-action`.
 */
export const stepDetailsQuery = ({
  steps,
  sessionsBelow,
  sessionIds,
  ...params
}: JourneyQueryParams &
  SessionScope & {
    steps: readonly JourneyStep[];
  }): ComposerQuery => {
  const filterEvals = esqlFilterEvals(params.filters ?? {});
  const documentConditions = esqlDocumentConditions(params.filters ?? {});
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
        ...sessionScopeConditions({ sessionIds, sessionsBelow }),
      ].join(' AND ')}`,
      ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
      ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
      ...stepEvals(),
      // A blank name is no name, so that the next source names the click.
      `| EVAL user_action_name = TRIM(TO_STRING(${SOURCE_USER_ACTION_NAME_FIELD})),
          element_action = TRIM(TO_STRING(${SOURCE_ELEMENT_ACTION_FIELD}))`,
      `| EVAL named_by_user_action = user_action_name IS NOT NULL AND user_action_name != "",
          named_by_attribute = element_action IS NOT NULL AND element_action != ""`,
      `| EVAL name = CASE(named_by_user_action, user_action_name, named_by_attribute, element_action, null),
          name_source = CASE(
            named_by_user_action, TO_STRING(${SOURCE_USER_ACTION_NAME_SOURCE_FIELD}),
            named_by_attribute, "attribute",
            null
          )`,
      `| STATS events = COUNT(*) BY step,
          tag = TO_LOWER(TO_STRING(${SOURCE_TAG_NAME_FIELD})),
          name,
          name_source,
          page`,
      // Only each step's most frequent combination is kept, a named one before an unnamed one, so
      // that the many names a shared selector can have do not crowd other steps out of the limit.
      `| INLINE STATS named_combinations = COUNT(name) BY step`,
      `| WHERE name IS NOT NULL OR named_combinations == 0`,
      `| INLINE STATS top_events = MAX(events) BY step`,
      `| WHERE events == top_events`,
      // Ties are broken by the values, so that the same step reads the same on every request.
      `| SORT step ASC, name ASC, name_source ASC, tag ASC, page ASC`,
      `| LIMIT ${STEP_DETAILS_ROWS}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');
};
