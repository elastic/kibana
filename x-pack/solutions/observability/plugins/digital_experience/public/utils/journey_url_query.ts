/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as t from 'io-ts';
import { inRangeFromStringRt } from '@kbn/io-ts-utils';
import {
  decodeJourneyPath,
  MAX_JOURNEY_PATH_PARAM_LENGTH,
  MAX_JOURNEY_SESSION_STEPS,
  MAX_JOURNEY_STEPS,
  MIN_JOURNEY_STEPS,
} from '../../common/journeys';
import { decodeJourneyStep, MAX_JOURNEY_STEP_PARAM_LENGTH } from '../../common/analysis/step';

/** A step as `encodeJourneyStep` encodes it, as long as the journey route takes it. */
const journeyStepParamRt = t.refinement(
  t.string,
  (value) =>
    value.length <= MAX_JOURNEY_STEP_PARAM_LENGTH && decodeJourneyStep(value) !== undefined,
  'JourneyStepParam'
);

/** Nodes of a journey as `encodeJourneyPath` encodes them, as long as the journey route takes them. */
const journeyPathParamRt = t.refinement(
  t.string,
  (value) =>
    value.length <= MAX_JOURNEY_PATH_PARAM_LENGTH && decodeJourneyPath(value) !== undefined,
  'JourneyPathParam'
);

/** The longest text the Transitions table is filtered by. */
export const MAX_JOURNEY_MOVES_SEARCH_LENGTH = 200;

/** The columns the Transitions table can be sorted by. */
export const JOURNEY_MOVES_SORT_FIELDS = {
  sessions: null,
  share: null,
  medianMs: null,
  jsErrors: null,
  frustration: null,
  wentBack: null,
  shareChange: null,
};
export type JourneyMovesSortField = keyof typeof JOURNEY_MOVES_SORT_FIELDS;

/**
 * The Journeys tab's settings in the URL, so a reload, Share or a link from a funnel shows the same
 * journey: the default of each when unset. The router drops a value the journey route would reject.
 */
export const journeyUrlQueryProps = {
  journeyDirection: t.keyof({ startsWith: null, endsWith: null }),
  // The session's entry, or its exit for a journey that ends with it, when unset.
  journeyAnchor: journeyStepParamRt,
  journeySteps: inRangeFromStringRt(MIN_JOURNEY_STEPS, MAX_JOURNEY_STEPS).pipe(t.Int),
  // Repeats are combined unless this is `false`.
  journeyCombine: t.literal('false'),
  // Clicks are steps when this is `true`.
  journeyClicks: t.literal('true'),
  // The nodes the journey is narrowed to; every session when unset.
  journeyThrough: journeyPathParamRt,
  // The earlier time range to compare the journey with; none when unset.
  journeyCompare: t.keyof({ previousPeriod: null, previousDay: null, previousWeek: null }),
  // The least and the most steps of its sessions; any when unset.
  journeyMinSessionSteps: inRangeFromStringRt(1, MAX_JOURNEY_SESSION_STEPS).pipe(t.Int),
  journeyMaxSessionSteps: inRangeFromStringRt(1, MAX_JOURNEY_SESSION_STEPS).pipe(t.Int),
  // The tab of Where to look; the first with something to show when unset.
  journeyInsights: t.keyof({ problemPaths: null, moves: null }),
  // How the Transitions table is filtered: by step name, by the offset of the column its moves
  // leave, by their least sessions, and to exits (or entries) or to sessions going back.
  journeyMovesSearch: t.refinement(
    t.string,
    (value) => value.length <= MAX_JOURNEY_MOVES_SEARCH_LENGTH,
    'JourneyMovesSearch'
  ),
  journeyMovesColumn: inRangeFromStringRt(-MAX_JOURNEY_STEPS, MAX_JOURNEY_STEPS).pipe(t.Int),
  journeyMovesMin: inRangeFromStringRt(1, Number.MAX_SAFE_INTEGER).pipe(t.Int),
  journeyMovesBoundary: t.literal('true'),
  journeyMovesWentBack: t.literal('true'),
  // How it is sorted; the nearest steps first, the busiest first of those, when unset.
  journeyMovesSort: t.keyof(JOURNEY_MOVES_SORT_FIELDS),
  journeyMovesSortDirection: t.keyof({ asc: null, desc: null }),
};

export const JOURNEY_URL_QUERY_KEYS = Object.keys(journeyUrlQueryProps) as Array<
  keyof typeof journeyUrlQueryProps
>;
