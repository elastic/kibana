/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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

/** The steps of a journey, the anchor's included. */
export const MIN_JOURNEY_STEPS = 2;
export const MAX_JOURNEY_STEPS = 10;
export const DEFAULT_JOURNEY_STEPS = 5;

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

/** The most steps the anchor picker lists, the steps of the most sessions first. */
export const JOURNEY_STEP_OPTIONS = 100;

/** A step of a column: one place, or the places not shown on their own. */
export interface JourneyNodeData {
  /** The encoded step, or `JOURNEY_OTHER_NODE_ID`; unique in its column. */
  id: string;
  /** Unset for the node of the other steps. */
  step?: JourneyStep;
  /** The sessions that went through it at this step. */
  sessions: number;
  /** How many steps the node of the other steps stands for. */
  otherSteps?: number;
}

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
}

export interface ApplicationJourneyResponse {
  /** From the earliest step to the latest. */
  columns: JourneyColumnData[];
  links: JourneyLinkData[];
  /** The sessions the journey is drawn from: those of the sample that reached the anchor. */
  sessions: number;
  /** Every session that reached the anchor, of which at most `JOURNEY_MAX_SESSIONS` are read. */
  matchingSessions: number;
  /**
   * Sessions with more page events past the anchor than `JOURNEY_MAX_SESSION_EVENTS`, whose
   * journey can lack steps when repeats are combined.
   */
  cappedSessions: number;
}

/** A step the anchor picker offers, with the sessions that went through it. */
export interface JourneyStepOption {
  step: JourneyStep;
  sessions: number;
}

export interface ApplicationJourneyStepsResponse {
  serviceName: string;
  /** The application's environments, for the tab's environment picker. */
  environments: string[];
  /** The steps of the most sessions first, at most `JOURNEY_STEP_OPTIONS`. */
  steps: JourneyStepOption[];
}
