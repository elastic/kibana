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
  decodeJourneyStep,
  MAX_JOURNEY_PATH_PARAM_LENGTH,
  MAX_JOURNEY_STEP_PARAM_LENGTH,
  MAX_JOURNEY_STEPS,
  MIN_JOURNEY_STEPS,
} from '../../common/journeys';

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
};

export const JOURNEY_URL_QUERY_KEYS = Object.keys(journeyUrlQueryProps) as Array<
  keyof typeof journeyUrlQueryProps
>;
