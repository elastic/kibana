/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JourneyStep } from './analysis/step';

/** A funnel has at least two steps: where people start and where they should end up. */
export const MIN_FUNNEL_STEPS = 2;
export const MAX_FUNNEL_STEPS = 10;

/** The longest a window can be. */
export const MAX_FUNNEL_WINDOW_DAYS = 90;

/** The longest id, label, attribute field and value of a funnel's definition. */
export const MAX_FUNNEL_ID_LENGTH = 64;
export const MAX_FUNNEL_LABEL_LENGTH = 128;
export const MAX_FUNNEL_FIELD_LENGTH = 256;
export const MAX_FUNNEL_VALUE_LENGTH = 256;

/** How a step's key is matched against the events: exactly, or as a pattern with `*` and `?`. */
export const FUNNEL_MATCH_MODES = ['is', 'wildcard', 'startsWith', 'endsWith', 'contains'] as const;
export type FunnelMatchMode = (typeof FUNNEL_MATCH_MODES)[number];

export interface FunnelStepMatch {
  step: JourneyStep;
  mode: FunnelMatchMode;
}

export const FUNNEL_CONDITION_OPERATORS = [
  'is',
  'isNot',
  'contains',
  'gt',
  'lt',
  'exists',
] as const;
export type FunnelConditionOperator = (typeof FUNNEL_CONDITION_OPERATORS)[number];

/** A condition on an attribute of the step's event, as the stored field it is read from. */
export interface FunnelStepCondition {
  field: string;
  operator: FunnelConditionOperator;
  /** What the field is compared with; none for `exists`. */
  value?: string | number;
}

export const FUNNEL_STEP_STATES = ['required', 'optional', 'disabled'] as const;
export type FunnelStepState = (typeof FUNNEL_STEP_STATES)[number];

export interface FunnelStepDefinition {
  /** Stable across edits, so that results, alerts and saved funnels can name a step. */
  id: string;
  /** Alternatives: an event of any of them is the step. */
  matches: FunnelStepMatch[];
  /** All of them hold for the step's event. */
  conditions?: FunnelStepCondition[];
  label?: string;
  state?: FunnelStepState;
  /** Reserved: the step has to happen this many times. */
  occurrence?: { atLeast: number };
  /** Reserved: an event of any of these between the previous step and this one fails the funnel. */
  excludes?: FunnelStepMatch[];
}

/** What a funnel counts: sessions, people (see `resolveIdentity`) or the values of an attribute. */
export type FunnelCountBy =
  | { type: 'session' }
  | { type: 'user' }
  /** `field` is the stored field of one of the application's own attributes. */
  | { type: 'attribute'; field: string };

/** Whether the steps of a funnel have to happen in one session or may span sessions. */
export const FUNNEL_SCOPES = ['withinSession', 'acrossSessions'] as const;
export type FunnelScope = (typeof FUNNEL_SCOPES)[number];

export const FUNNEL_WINDOW_UNITS = ['minutes', 'hours', 'days'] as const;
export type FunnelWindowUnit = (typeof FUNNEL_WINDOW_UNITS)[number];

/** What the window counts from: the first step, or the step before. */
export const FUNNEL_WINDOW_ANCHORS = ['firstStep', 'previousStep'] as const;
export type FunnelWindowAnchor = (typeof FUNNEL_WINDOW_ANCHORS)[number];

export interface FunnelWindow {
  value: number;
  unit: FunnelWindowUnit;
  anchor: FunnelWindowAnchor;
}

export interface FunnelDefinition {
  steps: FunnelStepDefinition[];
  countBy: FunnelCountBy;
  scope: FunnelScope;
  window: FunnelWindow;
  /** Reserved: `anyOrder` steps. */
  order?: 'ordered' | 'anyOrder';
  /** Reserved: an attribute that has to stay equal across the steps. */
  holdConstant?: string;
  /** Reserved: the version of this definition, for saved funnels. */
  schemaVersion?: number;
}

/** Counting by user across sessions, in a day from the first step. */
/**
 * The most identities a funnel counts exactly by default, and the most a request may ask for. Above
 * it the counts are estimated from a share of the identities (`FunnelSampling`).
 */
export const DEFAULT_FUNNEL_MAX_IDENTITIES = 100_000;
export const MAX_FUNNEL_MAX_IDENTITIES = 10_000_000;

export const DEFAULT_FUNNEL_COUNT_BY: FunnelCountBy = { type: 'user' };
export const DEFAULT_FUNNEL_SCOPE: FunnelScope = 'acrossSessions';
export const DEFAULT_FUNNEL_WINDOW: FunnelWindow = {
  value: 1,
  unit: 'days',
  anchor: 'firstStep',
};

/** The stored fields a funnel reads an application's own attributes from. */
export const FUNNEL_ATTRIBUTE_FIELD_PREFIXES = [
  'attributes.elastic.attributes.',
  'attributes.elastic.user.attributes.',
] as const;

const ATTRIBUTE_KEY = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** Whether `field` is one of the application's own attributes, which a funnel may read. */
export const isFunnelAttributeField = (field: string): boolean =>
  field.length <= MAX_FUNNEL_FIELD_LENGTH &&
  FUNNEL_ATTRIBUTE_FIELD_PREFIXES.some(
    (prefix) => field.startsWith(prefix) && ATTRIBUTE_KEY.test(field.slice(prefix.length))
  );

/**
 * Where a funnel's steps have to happen: counting sessions means that they happen in one session,
 * whatever the scope says.
 */
export const effectiveFunnelScope = ({ countBy, scope }: FunnelDefinition): FunnelScope =>
  countBy.type === 'session' ? 'withinSession' : scope;

/** The match modes that a funnel is run with: the others are in the type but not yet read. */
const BUILT_MATCH_MODES: readonly FunnelMatchMode[] = ['is', 'wildcard'];

const windowMinutes = ({ value, unit }: FunnelWindow): number =>
  value * { minutes: 1, hours: 60, days: 24 * 60 }[unit];

/**
 * What is wrong with a definition, or `undefined` when it can be run: a step count or window out
 * of bounds, an attribute that is not the application's own, and what the type reserves but no
 * query reads yet (alternatives, the other match modes, optional steps, repeated steps,
 * exclusions, any order, a held-constant attribute).
 */
export const funnelDefinitionIssue = ({
  steps,
  countBy,
  window,
  order,
  holdConstant,
}: FunnelDefinition): string | undefined => {
  if (steps.length < MIN_FUNNEL_STEPS || steps.length > MAX_FUNNEL_STEPS) {
    return `A funnel has ${MIN_FUNNEL_STEPS} to ${MAX_FUNNEL_STEPS} steps`;
  }
  if (new Set(steps.map(({ id }) => id)).size !== steps.length) {
    return 'The steps need different ids';
  }
  for (const { id, matches, conditions = [], state = 'required', occurrence, excludes } of steps) {
    if (matches.length !== 1) {
      return `Step "${id}" needs exactly one match: alternatives are not supported yet`;
    }
    if (!BUILT_MATCH_MODES.includes(matches[0].mode)) {
      return `Step "${id}" matches by "${matches[0].mode}", which is not supported yet`;
    }
    if (state !== 'required') {
      return `Step "${id}" is ${state}: only required steps are supported yet`;
    }
    if (occurrence !== undefined || (excludes !== undefined && excludes.length > 0)) {
      return `Step "${id}" uses repeats or exclusions, which are not supported yet`;
    }
    const unknownField = conditions.find(({ field }) => !isFunnelAttributeField(field));
    if (unknownField) {
      return `Step "${id}" has a condition on "${unknownField.field}", which is not an attribute of the application`;
    }
    const incomplete = conditions.find(
      ({ operator, value }) =>
        (operator === 'exists') !== (value === undefined) ||
        ((operator === 'gt' || operator === 'lt') && typeof value !== 'number')
    );
    if (incomplete) {
      return `The condition "${incomplete.operator}" on "${incomplete.field}" of step "${id}" has the wrong value`;
    }
  }
  if (countBy.type === 'attribute' && !isFunnelAttributeField(countBy.field)) {
    return `"${countBy.field}" is not an attribute of the application`;
  }
  if (window.value < 1 || windowMinutes(window) > MAX_FUNNEL_WINDOW_DAYS * 24 * 60) {
    return `The window is at least 1 and at most ${MAX_FUNNEL_WINDOW_DAYS} days`;
  }
  if (order !== undefined && order !== 'ordered') {
    return 'Only ordered funnels are supported yet';
  }
  if (holdConstant !== undefined) {
    return 'Holding an attribute constant is not supported yet';
  }
  return undefined;
};

/** What a funnel's run found at one step. */
export interface FunnelStepResult {
  id: string;
  /** The sessions, people or attribute values (`countBy`) that got this far. */
  reached: number;
  /** The sessions among them, which for a count of sessions are `reached`. */
  sessions: number;
  /** Of those that reached the first step, the share that got this far. */
  conversionFromFirst: number;
  /** Of those that reached the previous step, the share that got this far. */
  conversionFromPrevious: number;
  /** Those that reached the previous step and not this one. */
  dropOff: number;
  /** How long from the previous step to this one, by the median and the 90th percentile. */
  medianMs: number | null;
  p90Ms: number | null;
}

/** How the counts were read: all the events (`rate` 1), or a deterministic share of the identities. */
export interface FunnelSampling {
  rate: number;
  sampled: boolean;
  /** What the share is taken of, so that a person's events are in or out together. */
  key: 'identity';
}

export interface ApplicationFunnelResponse {
  serviceName: string;
  countBy: FunnelCountBy;
  steps: FunnelStepResult[];
  /**
   * The share of the counted identities that are a person or a recognised visitor, not just a
   * session: how far a count by user can be read as a count of people.
   */
  identifiedShare: number;
  sampling: FunnelSampling;
}
