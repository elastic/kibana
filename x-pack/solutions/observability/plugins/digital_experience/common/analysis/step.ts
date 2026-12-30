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
