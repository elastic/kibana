/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cloneDeep, get, isEqual } from 'lodash';
import {
  DEFAULT_DREAMING_INTERVAL,
  MIN_DREAMING_INTERVAL_MINUTES,
  maintenanceConfigOf,
  type AiIndexDreamingConfig,
} from './dreaming';
import { parseIntervalMinutes } from './validation';

export const BUDGET_TIERS = ['light', 'normal', 'heavy'] as const;
/** A preset of how much the memory automations of an AI index cost to run. */
export type BudgetTier = (typeof BUDGET_TIERS)[number];

export const AI_INDEX_BUDGETS = [...BUDGET_TIERS, 'custom'] as const;
/** A budget tier, or `custom` when the settings a tier presets were set by hand. */
export type AiIndexBudget = (typeof AI_INDEX_BUDGETS)[number];

/** The tier new AI indices start on. */
export const DEFAULT_BUDGET_TIER: BudgetTier = 'normal';

/** What an AI index with no stored budget has. */
export const budgetOf = (aiIndex: { budget?: AiIndexBudget }): AiIndexBudget =>
  aiIndex.budget ?? 'custom';

export const isBudgetTier = (budget: AiIndexBudget | undefined): budget is BudgetTier =>
  budget !== undefined && budget !== 'custom';

/** A setting a tier presets: a path into `{ dreaming: <dreaming config> }` and the value it takes. */
export interface BudgetSetting {
  path: string;
  value: unknown;
}

export interface BudgetTierDefinition {
  /** The settings the tier writes. Settings it does not list keep their value. */
  settings: readonly BudgetSetting[];
  /** Whether the relationships workflow runs. */
  relationships: boolean;
}

/**
 * The one table that defines the tiers. Retune a tier here; the server, the UI and the docs read
 * only this table. A tier may preset any setting, so add its path and value to `settings`.
 */
export const BUDGET_TIER_TABLE: Readonly<Record<BudgetTier, BudgetTierDefinition>> = {
  light: {
    settings: [
      { path: 'dreaming.enabled', value: true },
      { path: 'dreaming.schedule.interval', value: '48h' },
      { path: 'dreaming.maintenance.enabled', value: false },
    ],
    relationships: false,
  },
  normal: {
    settings: [
      { path: 'dreaming.enabled', value: true },
      { path: 'dreaming.schedule.interval', value: '24h' },
      { path: 'dreaming.maintenance.enabled', value: true },
      { path: 'dreaming.maintenance.schedule.interval', value: '24h' },
      { path: 'dreaming.maintenance.sweep_size', value: 200 },
      { path: 'dreaming.maintenance.neighbors', value: 5 },
    ],
    relationships: true,
  },
  heavy: {
    settings: [
      { path: 'dreaming.enabled', value: true },
      { path: 'dreaming.schedule.interval', value: '6h' },
      { path: 'dreaming.maintenance.enabled', value: true },
      { path: 'dreaming.maintenance.schedule.interval', value: '6h' },
      { path: 'dreaming.maintenance.sweep_size', value: 500 },
      { path: 'dreaming.maintenance.neighbors', value: 10 },
    ],
    relationships: true,
  },
};

/** Whether the relationships workflow runs on a budget. `custom` leaves it as it is, so it is not decided here. */
export const budgetRunsRelationships = (budget: BudgetTier): boolean =>
  BUDGET_TIER_TABLE[budget].relationships;

/** The value a tier gives a setting, or `undefined` when the tier does not preset it. */
export const budgetTierValue = (tier: BudgetTier, path: string): unknown =>
  BUDGET_TIER_TABLE[tier].settings.find((setting) => setting.path === path)?.value;

const LISTED_PATHS: readonly string[] = [
  ...new Set(BUDGET_TIERS.flatMap((tier) => BUDGET_TIER_TABLE[tier].settings.map((s) => s.path))),
];

const INTERVAL_PATHS: ReadonlySet<string> = new Set([
  'dreaming.schedule.interval',
  'dreaming.maintenance.schedule.interval',
]);

/** A config with its defaults filled in, so two spellings of one setting compare equal. */
const withDefaults = (dreaming: AiIndexDreamingConfig): { dreaming: unknown } => ({
  dreaming: {
    ...dreaming,
    schedule: {
      interval: dreaming.schedule?.interval ?? DEFAULT_DREAMING_INTERVAL,
    },
    maintenance: maintenanceConfigOf(dreaming.maintenance),
  },
});

const comparableValue = (config: { dreaming: unknown }, path: string): unknown => {
  const value = get(config, path);
  return INTERVAL_PATHS.has(path) && typeof value === 'string'
    ? (parseIntervalMinutes(value) ?? MIN_DREAMING_INTERVAL_MINUTES)
    : value;
};

const setPath = (target: Record<string, unknown>, path: string, value: unknown): void => {
  const keys = path.split('.');
  const last = keys.pop() as string;
  let node = target;
  for (const key of keys) {
    const next = node[key];
    node[key] = typeof next === 'object' && next !== null ? next : {};
    node = node[key] as Record<string, unknown>;
  }
  node[last] = value;
};

/** Writes the values of a tier over a dreaming config, leaving the settings it does not list. */
export const applyBudgetTier = (
  dreaming: AiIndexDreamingConfig,
  tier: BudgetTier
): AiIndexDreamingConfig => {
  const wrapped: { dreaming: AiIndexDreamingConfig } = {
    dreaming: cloneDeep(dreaming),
  };
  for (const { path, value } of BUDGET_TIER_TABLE[tier].settings) {
    setPath(wrapped, path, value);
  }
  return wrapped.dreaming;
};

/** Whether two dreaming configs differ in any setting a tier presets, after filling in defaults. */
export const differInBudgetSettings = (
  a: AiIndexDreamingConfig,
  b: AiIndexDreamingConfig
): boolean => {
  const left = withDefaults(a);
  const right = withDefaults(b);
  return LISTED_PATHS.some(
    (path) => !isEqual(comparableValue(left, path), comparableValue(right, path))
  );
};

export interface ResolvedBudget {
  dreaming: AiIndexDreamingConfig;
  budget: AiIndexBudget;
}

/**
 * The dreaming config to store and the budget it belongs to.
 *
 * With a tier requested, its values overwrite the settings it lists. Without a budget, the index
 * keeps its tier unless the incoming config changes a setting a tier presets, which makes it
 * custom. Never writes the connector or the maintenance mode.
 */
export const resolveBudget = ({
  stored,
  incoming,
  requested,
}: {
  stored: { budget?: AiIndexBudget; dreaming?: AiIndexDreamingConfig };
  incoming: AiIndexDreamingConfig;
  requested?: AiIndexBudget;
}): ResolvedBudget => {
  if (isBudgetTier(requested)) {
    return {
      dreaming: applyBudgetTier(incoming, requested),
      budget: requested,
    };
  }
  if (requested === 'custom') {
    return { dreaming: incoming, budget: 'custom' };
  }
  const current = budgetOf(stored);
  if (!isBudgetTier(current)) {
    return { dreaming: incoming, budget: 'custom' };
  }
  const changed = differInBudgetSettings(stored.dreaming ?? { enabled: false }, incoming);
  return { dreaming: incoming, budget: changed ? 'custom' : current };
};
