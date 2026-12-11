/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const FUNNEL_STEP_TYPES = ['page', 'click', 'outcome'] as const;

/**
 * What a step is made of:
 * - `page`: a view of the page route (`url.template`), e.g. `/checkout/payment`.
 * - `click`: a click on the element with the CSS selector, e.g. `#pay-now`.
 * - `outcome`: a request that succeeded (a 2xx or 3xx response), by its path and, optionally, its
 *   method, e.g. `POST /api/payment`.
 */
export type FunnelStepType = (typeof FUNNEL_STEP_TYPES)[number];

export interface FunnelStepDef {
  type: FunnelStepType;
  value: string;
  label?: string;
}

export const FUNNEL_MIN_STEPS = 2;
export const FUNNEL_MAX_STEPS = 8;
export const FUNNEL_STEP_VALUE_MAX_LENGTH = 200;
export const FUNNEL_STEP_LABEL_MAX_LENGTH = 80;
/** The sessions of a time range that a funnel reads. */
export const FUNNEL_MAX_SESSIONS = 10_000;
/** The sessions listed per step of those that stopped before it. */
export const FUNNEL_SAMPLE_SESSIONS = 8;
export const FUNNEL_MAX_PAGES = 50;
/** The `steps` query parameter is JSON, so its length is bounded as a whole. */
export const FUNNEL_STEPS_PARAM_MAX_LENGTH = 4_000;

/** home, product, cart, shipping, payment and confirmation: the checkout path of checkout-web. */
export const DEFAULT_CHECKOUT_FUNNEL_STEPS: readonly FunnelStepDef[] = [
  { type: 'page', value: '/', label: 'Home' },
  { type: 'page', value: '/products/{name}', label: 'Product' },
  { type: 'page', value: '/cart', label: 'Cart' },
  { type: 'page', value: '/checkout/shipping', label: 'Shipping' },
  { type: 'page', value: '/checkout/payment', label: 'Payment' },
  { type: 'page', value: '/checkout/confirmation', label: 'Confirmation' },
];

/** The steps an application starts with in the funnel editor. */
export const defaultFunnelSteps = (serviceName: string): FunnelStepDef[] =>
  serviceName === 'checkout-web' ? DEFAULT_CHECKOUT_FUNNEL_STEPS.map((step) => ({ ...step })) : [];

export const funnelStepLabel = ({ label, value, type }: FunnelStepDef): string => {
  const trimmed = label?.trim();
  if (trimmed) {
    return trimmed;
  }
  return type === 'click' ? `Click ${value.trim()}` : value.trim();
};

/** A request step's value is `<path>` or `<METHOD> <path>`. */
const REQUEST_STEP_PATTERN = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S.*)$/;

export const parseRequestStep = (value: string): { method?: string; path: string } => {
  const match = REQUEST_STEP_PATTERN.exec(value.trim());
  return match ? { method: match[1], path: match[2] } : { path: value.trim() };
};

/** The funnel steps of the `steps` query parameter, or null when it is not a valid list. */
export const parseFunnelSteps = (raw: string): FunnelStepDef[] | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length > FUNNEL_MAX_STEPS) {
    return null;
  }
  const steps: FunnelStepDef[] = [];
  for (const item of parsed) {
    const step = toStep(item);
    if (!step) {
      return null;
    }
    steps.push(step);
  }
  return steps;
};

const toStep = (item: unknown): FunnelStepDef | null => {
  if (typeof item !== 'object' || item === null) {
    return null;
  }
  const type = FUNNEL_STEP_TYPES.find((candidate) => 'type' in item && item.type === candidate);
  const value = 'value' in item && typeof item.value === 'string' ? item.value.trim() : '';
  const label = 'label' in item && typeof item.label === 'string' ? item.label.trim() : '';
  if (
    !type ||
    value.length === 0 ||
    value.length > FUNNEL_STEP_VALUE_MAX_LENGTH ||
    label.length > FUNNEL_STEP_LABEL_MAX_LENGTH
  ) {
    return null;
  }
  return { type, value, ...(label ? { label } : {}) };
};

/** When a session first did what each step asks for; null where it never did. */
export interface FunnelSessionTimes {
  sessionId: string;
  firstTimestamps: ReadonlyArray<number | null>;
}

export interface FunnelStepStats {
  label: string;
  type: FunnelStepType;
  value: string;
  /** Sessions that completed this step and every one before it, in order. */
  sessions: number;
  /** Share (0 to 1) of the sessions that completed the first step. */
  conversionFromStart: number;
  /** Share (0 to 1) of the sessions that completed the previous step; 1 for the first step. */
  conversionFromPrevious: number;
  /** Sessions that completed the previous step and stopped before this one. */
  dropOff: number;
  /** Median time from the previous step to this one, null for the first or without sessions. */
  medianMsFromPrevious: number | null;
  /** Some of the sessions behind `dropOff`, the most recent first. */
  droppedSessionIds: string[];
}

export interface FunnelResult {
  steps: FunnelStepStats[];
  /** Sessions that completed the first step. */
  started: number;
  /** Sessions that completed the last step. */
  completed: number;
}

export const median = (values: readonly number[]): number | null => {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * An ordered funnel: a session completes a step when it did what the step asks after it completed
 * the one before, judged on the first time it did each, so a session that views the cart, goes
 * back to the home page and returns is still past the cart.
 */
export const computeFunnel = (
  sessions: readonly FunnelSessionTimes[],
  steps: readonly FunnelStepDef[]
): FunnelResult => {
  const completedUpTo = sessions.map(({ firstTimestamps }) => {
    let completed = 0;
    let previous: number | null = null;
    for (let index = 0; index < steps.length; index++) {
      const timestamp = firstTimestamps[index] ?? null;
      if (timestamp === null || (previous !== null && timestamp < previous)) {
        break;
      }
      completed = index + 1;
      previous = timestamp;
    }
    return completed;
  });
  const started = completedUpTo.filter((completed) => completed >= 1).length;

  const stats = steps.map((step, index): FunnelStepStats => {
    const reached = completedUpTo.filter((completed) => completed > index).length;
    const reachedPrevious =
      index === 0 ? reached : completedUpTo.filter((completed) => completed >= index).length;
    const dropped =
      index === 0
        ? []
        : sessions.filter((_, sessionIndex) => completedUpTo[sessionIndex] === index);
    const gaps =
      index === 0
        ? []
        : sessions.flatMap(({ firstTimestamps }, sessionIndex) => {
            const from = firstTimestamps[index - 1];
            const to = firstTimestamps[index];
            return completedUpTo[sessionIndex] > index && from != null && to != null
              ? [to - from]
              : [];
          });
    return {
      label: funnelStepLabel(step),
      type: step.type,
      value: step.value,
      sessions: reached,
      conversionFromStart: started === 0 ? 0 : reached / started,
      conversionFromPrevious: reachedPrevious === 0 ? 0 : reached / reachedPrevious,
      dropOff: reachedPrevious - reached,
      medianMsFromPrevious: median(gaps),
      droppedSessionIds: [...dropped]
        .sort((a, b) => (b.firstTimestamps[0] ?? 0) - (a.firstTimestamps[0] ?? 0))
        .slice(0, FUNNEL_SAMPLE_SESSIONS)
        .map(({ sessionId }) => sessionId),
    };
  });

  return {
    steps: stats,
    started,
    completed: stats.length > 0 ? stats[stats.length - 1].sessions : 0,
  };
};

export interface FunnelPage {
  path: string;
  views: number;
}

export interface FunnelResponse extends FunnelResult {
  serviceName: string;
  environments: string[];
  /** The pages viewed in the time range, to build steps from. */
  pages: FunnelPage[];
  /** Sessions with activity in the time range, whether or not they started the funnel. */
  sessions: number;
  /** True when more sessions than a funnel reads (`FUNNEL_MAX_SESSIONS`) were active. */
  truncated: boolean;
}

export const percent = (share: number): string => `${(share * 100).toFixed(share >= 0.1 ? 0 : 1)}%`;
