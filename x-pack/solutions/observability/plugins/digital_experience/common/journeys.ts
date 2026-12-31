/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OverviewFilterName } from './overview_filters';
import { SESSIONS_LIST_MAX_SESSION_IDS, type FacetBucket } from './sessions';

/**
 * What a step of a journey or a funnel can be: a page (its route, or the path of its URL without
 * one, as Top pages names it), a click (the CSS selector of the element) or an action (the name of
 * an `action.<name>` event).
 */
export const JOURNEY_STEP_TYPES = ['page', 'click', 'action'] as const;

export type JourneyStepType = (typeof JOURNEY_STEP_TYPES)[number];

/** One place a session can go through, which a journey or a funnel names as a step. */
export interface JourneyStep {
  type: JourneyStepType;
  /** The page's route or path, the click's CSS selector or the action's name. */
  key: string;
}

/** The longest key a step param takes: a page path, CSS selector or action name. */
export const MAX_JOURNEY_STEP_KEY_LENGTH = 1024;

/** The longest step param, its type and separator included. */
export const MAX_JOURNEY_STEP_PARAM_LENGTH = MAX_JOURNEY_STEP_KEY_LENGTH + 'action:'.length;

const STEP_SEPARATOR = ':';

const isStepType = (value: string): value is JourneyStepType =>
  JOURNEY_STEP_TYPES.some((type) => type === value);

/**
 * A step as one string, e.g. `page:/checkout`, for the URL and the routes. The key keeps any
 * colon it has: only the first one separates the type.
 */
export const encodeJourneyStep = ({ type, key }: JourneyStep): string =>
  `${type}${STEP_SEPARATOR}${key}`;

/**
 * The step an encoded step names, or `undefined` for one of no known type or without a key. The
 * params that take a step bound its length (`MAX_JOURNEY_STEP_PARAM_LENGTH`); a step read from the
 * data can be longer.
 */
export const decodeJourneyStep = (value: string): JourneyStep | undefined => {
  const separator = value.indexOf(STEP_SEPARATOR);
  if (separator < 0) {
    return undefined;
  }
  const type = value.substring(0, separator);
  const key = value.substring(separator + 1);
  return isStepType(type) && key.trim() !== '' ? { type, key } : undefined;
};

/**
 * Where the anchor is in the journey: its first step, with where sessions went next, or its last,
 * with where they came from.
 */
export const JOURNEY_DIRECTIONS = ['startsWith', 'endsWith'] as const;

export type JourneyDirection = (typeof JOURNEY_DIRECTIONS)[number];

export const DEFAULT_JOURNEY_DIRECTION: JourneyDirection = 'startsWith';

/**
 * The steps of a journey, the anchor's included. The most is a cap on what a journey costs to
 * model, not on what reads well: the chart shows a few, and reveals more on demand.
 */
export const MIN_JOURNEY_STEPS = 2;
export const MAX_JOURNEY_STEPS = 50;
export const DEFAULT_JOURNEY_STEPS = 5;

/** Up to this many steps, the picker offers every count and a reveal adds a few steps. */
const JOURNEY_STEPS_ONE_BY_ONE = 10;
/** The steps a reveal adds up to `JOURNEY_STEPS_ONE_BY_ONE`. */
const JOURNEY_STEPS_REVEAL = 3;
/** Past `JOURNEY_STEPS_ONE_BY_ONE`, the counts the picker offers and a reveal goes to: every 5th. */
const JOURNEY_STEPS_INTERVAL = 5;

/** The step counts the picker offers: each up to 10, then every 5th up to `MAX_JOURNEY_STEPS`. */
export const JOURNEY_STEP_COUNTS: readonly number[] = [
  ...Array.from(
    { length: JOURNEY_STEPS_ONE_BY_ONE - MIN_JOURNEY_STEPS + 1 },
    (_, index) => MIN_JOURNEY_STEPS + index
  ),
  ...Array.from(
    { length: (MAX_JOURNEY_STEPS - JOURNEY_STEPS_ONE_BY_ONE) / JOURNEY_STEPS_INTERVAL },
    (_, index) => JOURNEY_STEPS_ONE_BY_ONE + (index + 1) * JOURNEY_STEPS_INTERVAL
  ),
];

/**
 * The steps a journey of `steps` shows once the sessions that went on are revealed: 3 more up to
 * 10, then the next of every 5th; `undefined` at `MAX_JOURNEY_STEPS`.
 */
export const revealedJourneySteps = (steps: number): number | undefined => {
  if (steps >= MAX_JOURNEY_STEPS) {
    return undefined;
  }
  if (steps < JOURNEY_STEPS_ONE_BY_ONE) {
    return Math.min(steps + JOURNEY_STEPS_REVEAL, JOURNEY_STEPS_ONE_BY_ONE);
  }
  return Math.min(
    (Math.floor(steps / JOURNEY_STEPS_INTERVAL) + 1) * JOURNEY_STEPS_INTERVAL,
    MAX_JOURNEY_STEPS
  );
};

/**
 * Only the sessions with this many steps in the time range: page views and actions, and clicks
 * when they are steps, each counted, a reload included. Either end is open when unset.
 */
export interface JourneySessionSteps {
  min?: number;
  max?: number;
}

/** The most steps a session-length bound takes. */
export const MAX_JOURNEY_SESSION_STEPS = 100_000;

/** The most sessions a journey reads: a sample, the same one for the same data. */
export const JOURNEY_MAX_SESSIONS = 10_000;

/**
 * The most page events of a session a journey reads from its anchor on, or back from it: enough
 * for every step but when the same page repeats many times in a row and repeats are combined.
 */
export const JOURNEY_MAX_SESSION_EVENTS = 100;

/** The steps a column of a journey shows; the others are one node, `JOURNEY_OTHER_NODE_ID`. */
export const JOURNEY_COLUMN_NODES = 6;

/** The id of the node that stands for the steps of a column that are not shown on their own. */
export const JOURNEY_OTHER_NODE_ID = 'other';

/**
 * The id of the node of the sessions that ended before a step of a journey that starts with the
 * anchor, and of those that started after one of a journey that ends with it.
 */
export const JOURNEY_EXIT_NODE_ID = 'exit';
export const JOURNEY_ENTRY_NODE_ID = 'entry';

/**
 * Where a journey stops showing a session that neither ended nor started within it: it went on past
 * the journey's last step (or came from before its first), or its steps past the events read are
 * unknown, as it has more than `JOURNEY_MAX_SESSION_EVENTS`.
 */
export type JourneyLimit = 'continues' | 'cutOff';

/** The ids of the nodes of the sessions the journey stops showing, by why it stops. */
export const JOURNEY_CONTINUES_NODE_ID = 'continues';
export const JOURNEY_CUT_OFF_NODE_ID = 'cutOff';

export const JOURNEY_LIMIT_NODE_IDS: Readonly<Record<JourneyLimit, string>> = {
  continues: JOURNEY_CONTINUES_NODE_ID,
  cutOff: JOURNEY_CUT_OFF_NODE_ID,
};

/** Whether a node is one of the sessions the journey stops showing (`JourneyLimit`). */
export const isJourneyLimitNode = (id: string): boolean =>
  id === JOURNEY_CONTINUES_NODE_ID || id === JOURNEY_CUT_OFF_NODE_ID;

/** The most steps the anchor picker lists, the steps of the most sessions first. */
export const JOURNEY_STEP_OPTIONS = 100;

/** How many suggestions of each kind (routes, clicks, actions) the step suggestions list by default. */
export const DEFAULT_STEP_SUGGESTIONS = 10;

/** The most suggestions of each kind a request for step suggestions can ask for. */
export const MAX_STEP_SUGGESTIONS = 50;

/** The most sessions of a step whose errors, frustration and web vitals are read. */
export const JOURNEY_EVIDENCE_SESSIONS = 500;

/** The most sessions of a step that "Watch sessions" lists: as many as the list filters by. */
export const JOURNEY_WATCH_SESSIONS = SESSIONS_LIST_MAX_SESSION_IDS;

/** Where the session was before or after the journey: its end, or its start. */
export type JourneyBoundary = 'exit' | 'entry';

/**
 * Where EDOT Browser takes the name of a click from: `attribute` is a `data-otel-action` the
 * developer chose, `label` and `text` are what it read from the element, and `selector` is the
 * CSS selector, when the element gave nothing better.
 */
export const CLICK_NAME_SOURCES = ['attribute', 'label', 'text', 'selector'] as const;

export type ClickNameSource = (typeof CLICK_NAME_SOURCES)[number];

export const isClickNameSource = (value: unknown): value is ClickNameSource =>
  CLICK_NAME_SOURCES.some((source) => source === value);

/** Where a click or action step happened, and on what, to name it. */
export interface JourneyStepDetails {
  /** The clicked element's tag, lowercase, e.g. `button`. */
  tagName?: string;
  /**
   * The clicked element's readable name: EDOT Browser's `browser.user_action.name`, or else the
   * `data-otel-action` attribute of data it sent before it named clicks.
   */
  name?: string;
  /** Where `name` comes from, when the click says so. */
  nameSource?: ClickNameSource;
  /** The page it happened on the most, as Top pages names it. */
  page?: string;
}

/** A step of a column: one place, the places not shown on their own, or where sessions ended. */
export interface JourneyNodeData {
  /**
   * The encoded step, `JOURNEY_OTHER_NODE_ID`, `JOURNEY_EXIT_NODE_ID`, `JOURNEY_ENTRY_NODE_ID` or
   * one of `JOURNEY_LIMIT_NODE_IDS`.
   */
  id: string;
  /** Unset for the node of the other steps, a boundary and a limit. */
  step?: JourneyStep;
  /** The sessions that went through it at this step. */
  sessions: number;
  /** How many steps the node of the other steps stands for. */
  otherSteps?: number;
  /** Set for the sessions that ended before this step, or started after it. */
  boundary?: JourneyBoundary;
  /** Set for the sessions the journey stops showing at this step, and why. */
  limit?: JourneyLimit;
  /** For a click or action step: where it happened, and on what. */
  details?: JourneyStepDetails;
}

/** A node of a journey: its column, as steps from the anchor, and its id in that column. */
export interface JourneyNodeRef {
  offset: number;
  id: string;
}

/** The longest list of nodes a journey is narrowed to, as `encodeJourneyPath` encodes it. */
export const MAX_JOURNEY_PATH_PARAM_LENGTH = 4096;

/** The nodes a journey is narrowed to as one string, for the URL and the routes. */
export const encodeJourneyPath = (path: readonly JourneyNodeRef[]): string =>
  JSON.stringify(path.map(({ offset, id }) => [offset, id]));

/**
 * The nodes an encoded path names, or `undefined` for one that is not a list of `[offset, id]`
 * pairs, each in a column of its own: a journey's columns are its steps and the one past them,
 * where it shows the sessions that ended or went on.
 */
export const decodeJourneyPath = (value: string): JourneyNodeRef[] | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_JOURNEY_STEPS + 1) {
    return undefined;
  }
  const path: JourneyNodeRef[] = [];
  for (const entry of parsed) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      !Number.isInteger(entry[0]) ||
      Math.abs(entry[0]) > MAX_JOURNEY_STEPS ||
      typeof entry[1] !== 'string' ||
      entry[1] === ''
    ) {
      return undefined;
    }
    path.push({ offset: entry[0], id: entry[1] });
  }
  const offsets = new Set(path.map(({ offset }) => offset));
  return offsets.size === path.length ? path : undefined;
};

/** The sessions' steps the same number of steps from the anchor. */
export interface JourneyColumnData {
  /** Steps from the anchor: 0 for the anchor's column, negative before it, positive after it. */
  offset: number;
  /** The sessions that went on to this step; the anchor's column has every session. */
  sessions: number;
  /** The most sessions first. */
  nodes: JourneyNodeData[];
}

/** The sessions that went from a node of a column to a node of the next. */
export interface JourneyLinkData {
  /** The index of the source's column in `columns`. */
  sourceColumn: number;
  source: string;
  targetColumn: number;
  target: string;
  sessions: number;
  /** Those of them that went back to the step they were on before the source; unset for none. */
  wentBack?: number;
}

/**
 * What a journey is compared with: the same journey in an earlier time range, as long as the
 * journey's, just before it or a day or a week before it.
 */
export const JOURNEY_COMPARISONS = ['previousPeriod', 'previousDay', 'previousWeek'] as const;

export type JourneyComparison = (typeof JOURNEY_COMPARISONS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

/** The time range a journey of `start` to `end`, in epoch milliseconds, is compared with. */
export const journeyComparisonRange = (
  comparison: JourneyComparison,
  { start, end }: { start: number; end: number }
): { start: number; end: number } => {
  switch (comparison) {
    case 'previousPeriod':
      return { start: start - (end - start), end: start };
    case 'previousDay':
      return { start: start - DAY_MS, end: end - DAY_MS };
    case 'previousWeek':
      return { start: start - 7 * DAY_MS, end: end - 7 * DAY_MS };
  }
};

/**
 * The same journey in the time range it is compared with, counted on the journey's own nodes: a
 * step the journey's column shows is its node, and one it folds is on its node of the other steps.
 */
export interface JourneyComparisonData {
  comparison: JourneyComparison;
  /** Its time range, as ISO dates. */
  start: string;
  end: string;
  /** The sessions it is drawn from, and every session that reached the anchor. */
  sessions: number;
  matchingSessions: number;
  /** As `ApplicationJourneyResponse['sessionShare']`, for its time range. */
  sessionShare?: number;
  /** One for each of the journey's columns, in their order: their sessions and their nodes'. */
  columns: Array<{
    offset: number;
    sessions: number;
    nodes: Array<{ id: string; sessions: number }>;
  }>;
  /** The sessions between two of the journey's nodes, as `JourneyLinkData` gives them. */
  links: Array<{ sourceColumn: number; source: string; target: string; sessions: number }>;
}

export interface ApplicationJourneyResponse {
  /** From the earliest step to the latest. */
  columns: JourneyColumnData[];
  links: JourneyLinkData[];
  /** The sessions the journey is drawn from: those of the sample that reached the anchor. */
  sessions: number;
  /**
   * Every session that reached the anchor, of which at most `JOURNEY_MAX_SESSIONS` are read: an
   * estimate when `sessionShare` is set.
   */
  matchingSessions: number;
  /**
   * The share of the sessions the journey read, from 0 to 1, when it read a slice of them by their
   * ids, as it does when far more sessions reached the anchor than the sample needs. Unset when it
   * read every session.
   */
  sessionShare?: number;
  /**
   * Sessions with more page events past the anchor than `JOURNEY_MAX_SESSION_EVENTS`, whose
   * journey can lack steps when repeats are combined.
   */
  cappedSessions: number;
  /** The journey in the time range it is compared with, when it is. */
  comparison?: JourneyComparisonData;
  /**
   * For each node, by the index of its column and its id, the links its sessions took before and
   * after it, by their index in `links`: the paths through it, which the chart lights up for it.
   */
  nodeLinks?: Array<{ column: number; id: string; links: number[] }>;
}

/** A JS error that sessions hit at a step, as its type and message read. */
export interface JourneyStepError {
  type: string | null;
  message: string | null;
  sessions: number;
  /** The sessions to watch for it: at most `JOURNEY_WATCH_SESSIONS`. */
  sessionIds: string[];
}

/** An element that sessions were frustrated by at a step, by its CSS selector. */
export interface JourneyStepTarget {
  selector: string;
  sessions: number;
  /** The sessions to watch for it: at most `JOURNEY_WATCH_SESSIONS`. */
  sessionIds: string[];
}

/**
 * A request that failed for sessions at a step: its method and path, and the statuses it failed
 * with, as the Network tab counts a failed request (an HTTP error status, or no response).
 */
export interface JourneyStepFailedRequest {
  method: string | null;
  /** The path of its URL, a segment that looks like an id as `{id}`; `null` without a URL. */
  path: string | null;
  /** Its HTTP statuses, the most frequent first; `null` for a request that got no response. */
  statuses: Array<number | null>;
  sessions: number;
  /** The sessions to watch for it: at most `JOURNEY_WATCH_SESSIONS`. */
  sessionIds: string[];
}

/** What the sessions of a step ran into while they were on it. */
export interface JourneyStepEvidence {
  /** The sessions it was read from: at most `JOURNEY_EVIDENCE_SESSIONS`. */
  sessions: number;
  /** Sessions with at least one JS error on the step. */
  jsErrorSessions: number;
  /** The errors of the most sessions first. */
  topErrors: JourneyStepError[];
  /** Sessions with at least one failed request on the step. */
  failedRequestSessions: number;
  /** The failed requests of the most sessions first. */
  topFailedRequests: JourneyStepFailedRequest[];
  /** Sessions with a rage, dead or error click on the step. */
  frustratedSessions: number;
  rageClicks: number;
  deadClicks: number;
  errorClicks: number;
  /** The elements of the most frustrated sessions first. */
  topTargets: JourneyStepTarget[];
  /** The 75th percentile of the LCP and INP the step reported, `null` without one. */
  lcpP75Ms: number | null;
  inpP75Ms: number | null;
  /** Sessions that measured an LCP on the step: a page load, not a route change. */
  lcpSessions: number;
  /** Sessions whose LCP on the step was poor (above 4 s). */
  poorLcpSessions: number;
}

export interface ApplicationJourneyStepResponse {
  /** The sessions of the sample that went through the node. */
  sessions: number;
  /**
   * For a step, what its sessions ran into while on it. For the node of the sessions that ended,
   * what they ran into on their last step, and `continued` what the sessions that went on from the
   * same column ran into on theirs; for the node of those that started, their first step.
   */
  evidence: JourneyStepEvidence;
  continued?: JourneyStepEvidence;
  /** Sessions to watch, those with errors or frustration on the step first. */
  sessionIds: string[];
  /** Of `evidence`, the sessions to watch for each signal: at most `JOURNEY_WATCH_SESSIONS`. */
  jsErrorSessionIds: string[];
  failedRequestSessionIds: string[];
  frustratedSessionIds: string[];
}

/** What a node's sessions can run into on its step, which a badge on the node calls out. */
export const JOURNEY_SIGNAL_KINDS = [
  'jsErrors',
  'failedRequests',
  'frustration',
  'poorLcp',
] as const;

export type JourneySignalKind = (typeof JOURNEY_SIGNAL_KINDS)[number];

/** Shares of sessions, from 0 to 1, that hit each signal on a step. */
export type JourneySignalShares = Record<JourneySignalKind, number>;

/**
 * What the sessions of one node ran into on its step: on the step before, for an exit. The share
 * of poor LCPs is of the sessions that measured one, as a route change measures none.
 */
export interface JourneyNodeSignals extends JourneySignalShares {
  offset: number;
  id: string;
  /** The node's sessions they were read from. */
  sessions: number;
  /** Those of them that measured an LCP on the step. */
  lcpSessions: number;
}

/** The nodes from the anchor a problem path is made of, the anchor's included. */
export const JOURNEY_PATH_LENGTH = 3;
/** The problem paths a journey lists. */
export const JOURNEY_PROBLEM_PATHS = 10;
/** A path needs this many sessions read for a share of them to say anything. */
export const JOURNEY_PATH_MIN_SESSIONS = 5;

/** A way sessions went from the anchor, and how many of them ran into trouble on it. */
export interface JourneyProblemPath {
  /** In time order; a boundary node when its sessions ended or started on it. */
  nodes: JourneyNodeRef[];
  /** The sessions of the journey that went this way. */
  sessions: number;
  /** Those of them whose errors and frustration were read. */
  sampledSessions: number;
  /** Shares of the sessions read. */
  jsErrors: number;
  frustration: number;
  /** The sessions that went this way and hit a JS error or frustration on it, estimated. */
  troubledSessions: number;
  /** The 75th percentile of the time from its first step to its last, `null` for one step. */
  p75Ms: number | null;
}

/** How long a move between two nodes of the chart took, and how its sessions fared before it. */
export interface JourneyMoveSignals {
  source: JourneyNodeRef;
  target: JourneyNodeRef;
  /**
   * The median time from the step it left to the next, `null` for a move to an exit or from an
   * entry, or of fewer than `JOURNEY_SIGNAL_MIN_SESSIONS` sessions.
   */
  medianMs: number | null;
  /** The 75th percentile of that time, `null` when the median is. */
  p75Ms: number | null;
  /**
   * Shares of the sessions read that made it with a JS error or frustration on the step it left,
   * or on the step they started on for a move from an entry; `null` with fewer than
   * `JOURNEY_SIGNAL_MIN_SESSIONS` of them read.
   */
  jsErrors: number | null;
  frustration: number | null;
}

export interface ApplicationJourneySignalsResponse {
  /** The sessions of the journey they were read from: at most `JOURNEY_EVIDENCE_SESSIONS`. */
  sessions: number;
  /** The shares of every step of the journey, weighed by its sessions. */
  baseline: JourneySignalShares;
  nodes: JourneyNodeSignals[];
  /** The paths of the most troubled sessions first. */
  problemPaths: JourneyProblemPath[];
  /** Every move of the chart, as its links draw them. */
  moves: JourneyMoveSignals[];
  /** Where the click and action steps of the problem paths happened, by encoded step. */
  steps: Record<string, JourneyStepDetails>;
}

/** A node needs this many sessions read for a share of them to stand out. */
export const JOURNEY_SIGNAL_MIN_SESSIONS = 10;
/** A share below this stands out from nothing. */
export const JOURNEY_SIGNAL_MIN_SHARE = 0.05;
/** A share stands out at this many times the journey's. */
export const JOURNEY_SIGNAL_MIN_RATIO = 1.5;

/** The z of a two-sided test at 95%: a change beyond it is unlikely to be chance. */
const SIGNIFICANT_Z = 1.96;

/**
 * Whether a share of `count` of `total` sessions changed from `countBefore` of `totalBefore` by more
 * than chance, by a two-proportion z-test at 95%, of at least `JOURNEY_SIGNAL_MIN_SESSIONS` sessions
 * on each side.
 */
export const isSignificantShareChange = (
  { count, total }: { count: number; total: number },
  { count: countBefore, total: totalBefore }: { count: number; total: number }
): boolean => {
  if (total < JOURNEY_SIGNAL_MIN_SESSIONS || totalBefore < JOURNEY_SIGNAL_MIN_SESSIONS) {
    return false;
  }
  const pooled = (count + countBefore) / (total + totalBefore);
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / total + 1 / totalBefore));
  return error > 0 && Math.abs(count / total - countBefore / totalBefore) / error >= SIGNIFICANT_Z;
};

/** How many times the journey's share a share is: infinite when the journey has none. */
export const journeyShareRatio = (share: number, baseline: number): number =>
  baseline > 0 ? share / baseline : Number.POSITIVE_INFINITY;

/**
 * Whether a share stands out from the journey's: at least `JOURNEY_SIGNAL_MIN_SHARE`, and
 * `JOURNEY_SIGNAL_MIN_RATIO` times the journey's.
 */
export const isOutstandingShare = (share: number, baseline: number): boolean =>
  share >= JOURNEY_SIGNAL_MIN_SHARE &&
  journeyShareRatio(share, baseline) >= JOURNEY_SIGNAL_MIN_RATIO;

/**
 * The signals a node's sessions hit far more than the journey's, the most above it first: shares
 * that stand out (`isOutstandingShare`), of at least `JOURNEY_SIGNAL_MIN_SESSIONS` sessions.
 */
export const outstandingJourneySignals = (
  node: JourneyNodeSignals,
  baseline: JourneySignalShares
): JourneySignalKind[] => {
  const readFrom = (kind: JourneySignalKind) =>
    kind === 'poorLcp' ? node.lcpSessions : node.sessions;
  const ratio = (kind: JourneySignalKind) => journeyShareRatio(node[kind], baseline[kind]);
  return JOURNEY_SIGNAL_KINDS.filter(
    (kind) =>
      readFrom(kind) >= JOURNEY_SIGNAL_MIN_SESSIONS &&
      isOutstandingShare(node[kind], baseline[kind])
  ).sort((a, b) => ratio(b) - ratio(a));
};

/** A step the anchor picker offers, with the sessions that went through it. */
export interface JourneyStepOption {
  step: JourneyStep;
  sessions: number;
  /** For a click or action step: where it happened, and on what. */
  details?: JourneyStepDetails;
}

/**
 * What a funnel can be built from in an application, by kind: its pages, the elements users click
 * (named as clicks are, with where the name comes from) and its named actions, each the sessions
 * of the most first and with their sessions counted.
 */
export interface ApplicationStepSuggestionsResponse {
  serviceName: string;
  routes: JourneyStepOption[];
  clicks: JourneyStepOption[];
  actions: JourneyStepOption[];
  /** As `ApplicationJourneyResponse['sessionShare']`: the sessions are estimated when it is set. */
  sessionShare?: number;
}

/**
 * The Overview's filters the Journeys tab offers: those on a session's device and app, not those
 * on a page, which would keep the views of one page only.
 */
export const JOURNEY_FILTER_NAMES = [
  'browser',
  'os',
  'device',
  'country',
  'appVersion',
] as const satisfies readonly OverviewFilterName[];

export type JourneyFilterName = (typeof JOURNEY_FILTER_NAMES)[number];

export interface ApplicationJourneyStepsResponse {
  serviceName: string;
  /** The application's environments, for the tab's environment picker. */
  environments: string[];
  /** Each filter's most used values, narrowed by the other selected filters. */
  filterOptions: Record<JourneyFilterName, FacetBucket[]>;
  /** The steps of the most sessions first, at most `JOURNEY_STEP_OPTIONS`. */
  steps: JourneyStepOption[];
  /**
   * As `ApplicationJourneyResponse['sessionShare']`: the steps' sessions are estimated from a slice
   * of the sessions when it is set.
   */
  sessionShare?: number;
}
