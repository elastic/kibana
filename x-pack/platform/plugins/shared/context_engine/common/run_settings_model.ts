/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  DEFAULT_DREAMING_INTERVAL,
  DEFAULT_MAINTENANCE_INTERVAL,
  DEFAULT_MAINTENANCE_NEIGHBORS,
  DEFAULT_MAINTENANCE_SWEEP_SIZE,
  maintenanceConfigOf,
  type AiIndexDreamingConfig,
  type DreamingMaintenanceConfig,
  type MaintenanceMode,
} from './dreaming';
import { DEFAULT_FEEDBACK_ANALYSIS_INTERVAL } from './constants';
import { parseIntervalMinutes } from './validation';

/** The budget tiers an AI index can pick. */
export const BUDGET_TIERS = ['light', 'normal', 'heavy'] as const;
export type BudgetTier = (typeof BUDGET_TIERS)[number];
/** A tier, or `custom` once a setting differs from the tier it was based on. */
export type Budget = BudgetTier | 'custom';

/** What a knob reads when the workflows it sets disagree. */
export const MIXED = 'mixed' as const;
export type Mixed = typeof MIXED;

/** The settings of the Customize area, named by intent and not by workflow. */
export const KNOB_IDS = [
  'dreaming',
  'learn_every',
  'link_relationships',
  'tidy_up',
  'analyze_feedback_every',
] as const;
export type KnobId = (typeof KNOB_IDS)[number];

/** The scheduled automations Context Engine manages for an AI index. */
export const MANAGED_AUTOMATION_KINDS = [
  'dreaming',
  'transcript_dreaming',
  'relationships',
  'tidy_up',
  'feedback_analysis',
] as const;
export type ManagedAutomationKind = (typeof MANAGED_AUTOMATION_KINDS)[number];

/** The managed automations a "Learn every" interval is applied to. */
export const LEARN_EVERY_TARGETS: readonly ManagedAutomationKind[] = [
  'dreaming',
  'transcript_dreaming',
  'relationships',
];

/** Intent kept in `run_automations` on the AI index document. */
export interface AiIndexRunAutomations {
  /** The budget the user last chose. `custom` once a setting was changed by hand. */
  budget?: Budget;
  /** The tier a `custom` budget started from. */
  based_on?: BudgetTier;
  /**
   * The interval feedback analysis ran at when dreaming was set up on a stored tier that sets
   * another one. It was left alone, and does not make the budget Custom, for as long as feedback
   * analysis still runs at exactly this interval. Any other interval, set through the run settings
   * or the feedback analysis API, reads as a change from the tier again.
   */
  feedback_kept_interval?: string;
  /** Whether relationships are linked. Missing: on. */
  link_relationships?: boolean;
  /** Whether Run automations is off. */
  paused?: boolean;
  paused_at?: string;
  paused_by?: string;
  resumed_at?: string;
  resumed_by?: string;
  /** Whether each paused automation was on, by workflow id, restored on resume. */
  snapshot?: Record<string, boolean>;
}

/** The values a tier writes. The Tidy up mode is never part of a tier. */
export interface TierPreset {
  learnEvery: string;
  linkRelationships: boolean;
  tidyUp: { enabled: boolean; every?: string };
  analyzeFeedbackEvery: string;
  /** Maintenance depth; missing: the defaults. */
  depth?: { neighbors: number; sweepSize: number };
}

export const TIER_PRESETS: Record<BudgetTier, TierPreset> = {
  light: {
    learnEvery: '48h',
    linkRelationships: true,
    tidyUp: { enabled: false },
    analyzeFeedbackEvery: '7d',
  },
  normal: {
    learnEvery: '24h',
    linkRelationships: true,
    tidyUp: { enabled: true, every: '24h' },
    analyzeFeedbackEvery: '24h',
    depth: { neighbors: 5, sweepSize: 200 },
  },
  heavy: {
    learnEvery: '6h',
    linkRelationships: true,
    tidyUp: { enabled: true, every: '6h' },
    analyzeFeedbackEvery: '12h',
    depth: { neighbors: 10, sweepSize: 500 },
  },
};

/** The tier a Custom budget starts from when nothing says otherwise. */
export const DEFAULT_BASED_ON_TIER: BudgetTier = 'normal';

export type SettingsLevel = 'simple' | 'advanced' | 'api_only' | 'deprecated';
export type SettingsGroup = 'effort_and_cost' | 'dreaming';

export interface RunSettingModelEntry {
  /** The knob id or the dreaming config key. */
  key: string;
  group: SettingsGroup;
  level: SettingsLevel;
  /** Where the intent is stored on the AI index document. */
  intent: string;
  /** The managed automations the setting is applied to. Empty: none, it only changes what they do. */
  targets: readonly ManagedAutomationKind[];
  /** What each tier writes; missing: tiers leave the setting alone. */
  tiers?: Partial<Record<BudgetTier, unknown>>;
}

/** The Customize knobs, each declared once with where its intent lives and what it applies to. */
export const KNOB_MODEL: Record<KnobId, RunSettingModelEntry> = {
  dreaming: {
    key: 'dreaming',
    group: 'effort_and_cost',
    level: 'advanced',
    intent: 'dreaming.enabled',
    targets: ['dreaming', 'transcript_dreaming', 'relationships', 'tidy_up'],
  },
  learn_every: {
    key: 'learn_every',
    group: 'effort_and_cost',
    level: 'simple',
    intent: 'dreaming.schedule.interval',
    targets: LEARN_EVERY_TARGETS,
    tiers: {
      light: TIER_PRESETS.light.learnEvery,
      normal: TIER_PRESETS.normal.learnEvery,
      heavy: TIER_PRESETS.heavy.learnEvery,
    },
  },
  link_relationships: {
    key: 'link_relationships',
    group: 'effort_and_cost',
    level: 'simple',
    intent: 'run_automations.link_relationships',
    targets: ['relationships'],
    tiers: {
      light: TIER_PRESETS.light.linkRelationships,
      normal: TIER_PRESETS.normal.linkRelationships,
      heavy: TIER_PRESETS.heavy.linkRelationships,
    },
  },
  tidy_up: {
    key: 'tidy_up',
    group: 'effort_and_cost',
    level: 'simple',
    intent: 'dreaming.maintenance',
    targets: ['tidy_up'],
    tiers: {
      light: TIER_PRESETS.light.tidyUp,
      normal: TIER_PRESETS.normal.tidyUp,
      heavy: TIER_PRESETS.heavy.tidyUp,
    },
  },
  analyze_feedback_every: {
    key: 'analyze_feedback_every',
    group: 'effort_and_cost',
    level: 'simple',
    intent: 'feedback_analysis.schedule.interval',
    targets: ['feedback_analysis'],
    tiers: {
      light: TIER_PRESETS.light.analyzeFeedbackEvery,
      normal: TIER_PRESETS.normal.analyzeFeedbackEvery,
      heavy: TIER_PRESETS.heavy.analyzeFeedbackEvery,
    },
  },
};

type MaintenanceKey = Exclude<keyof DreamingMaintenanceConfig, 'schedule'>;

/** Every key of a dreaming config, flattened to the dotted path the model declares it by. */
export type DreamingConfigKey =
  | Exclude<keyof AiIndexDreamingConfig, 'maintenance' | 'schedule'>
  | 'schedule.interval'
  | `maintenance.${MaintenanceKey}`
  | 'maintenance.schedule.interval';

/** Every dreaming config key, declared once. The type forces a new key to be added here. */
export const DREAMING_CONFIG_MODEL: Record<DreamingConfigKey, RunSettingModelEntry> = {
  enabled: {
    key: 'enabled',
    group: 'effort_and_cost',
    level: 'advanced',
    intent: 'dreaming.enabled',
    targets: KNOB_MODEL.dreaming.targets,
  },
  'schedule.interval': {
    key: 'schedule.interval',
    group: 'effort_and_cost',
    level: 'deprecated',
    intent: 'dreaming.schedule.interval',
    targets: LEARN_EVERY_TARGETS,
    tiers: KNOB_MODEL.learn_every.tiers,
  },
  instructions: {
    key: 'instructions',
    group: 'dreaming',
    level: 'simple',
    intent: 'dreaming.instructions',
    targets: [],
  },
  connector_id: {
    key: 'connector_id',
    group: 'dreaming',
    level: 'api_only',
    intent: 'dreaming.connector_id',
    targets: [],
  },
  settle_minutes: {
    key: 'settle_minutes',
    group: 'dreaming',
    level: 'api_only',
    intent: 'dreaming.settle_minutes',
    targets: [],
  },
  facts: {
    key: 'facts',
    group: 'dreaming',
    level: 'simple',
    intent: 'dreaming.facts',
    targets: [],
  },
  entities: {
    key: 'entities',
    group: 'dreaming',
    level: 'simple',
    intent: 'dreaming.entities',
    targets: [],
  },
  relationships: {
    key: 'relationships',
    group: 'dreaming',
    level: 'simple',
    intent: 'dreaming.relationships',
    targets: [],
  },
  'maintenance.enabled': {
    key: 'maintenance.enabled',
    group: 'effort_and_cost',
    level: 'deprecated',
    intent: 'dreaming.maintenance.enabled',
    targets: ['tidy_up'],
    tiers: {
      light: TIER_PRESETS.light.tidyUp.enabled,
      normal: TIER_PRESETS.normal.tidyUp.enabled,
      heavy: TIER_PRESETS.heavy.tidyUp.enabled,
    },
  },
  'maintenance.mode': {
    key: 'maintenance.mode',
    group: 'effort_and_cost',
    level: 'advanced',
    intent: 'dreaming.maintenance.mode',
    targets: ['tidy_up'],
  },
  'maintenance.schedule.interval': {
    key: 'maintenance.schedule.interval',
    group: 'effort_and_cost',
    level: 'deprecated',
    intent: 'dreaming.maintenance.schedule.interval',
    targets: ['tidy_up'],
    tiers: {
      normal: TIER_PRESETS.normal.tidyUp.every,
      heavy: TIER_PRESETS.heavy.tidyUp.every,
    },
  },
  'maintenance.neighbors': {
    key: 'maintenance.neighbors',
    group: 'effort_and_cost',
    level: 'api_only',
    intent: 'dreaming.maintenance.neighbors',
    targets: ['tidy_up'],
    tiers: {
      light: DEFAULT_MAINTENANCE_NEIGHBORS,
      normal: TIER_PRESETS.normal.depth?.neighbors,
      heavy: TIER_PRESETS.heavy.depth?.neighbors,
    },
  },
  'maintenance.conflict_resolution': {
    key: 'maintenance.conflict_resolution',
    group: 'effort_and_cost',
    level: 'api_only',
    intent: 'dreaming.maintenance.conflict_resolution',
    targets: ['tidy_up'],
  },
  'maintenance.max_stale_removals_percent': {
    key: 'maintenance.max_stale_removals_percent',
    group: 'effort_and_cost',
    level: 'api_only',
    intent: 'dreaming.maintenance.max_stale_removals_percent',
    targets: ['tidy_up'],
  },
  'maintenance.max_model_removals_percent': {
    key: 'maintenance.max_model_removals_percent',
    group: 'effort_and_cost',
    level: 'api_only',
    intent: 'dreaming.maintenance.max_model_removals_percent',
    targets: ['tidy_up'],
  },
  'maintenance.sweep_size': {
    key: 'maintenance.sweep_size',
    group: 'effort_and_cost',
    level: 'api_only',
    intent: 'dreaming.maintenance.sweep_size',
    targets: ['tidy_up'],
    tiers: {
      light: DEFAULT_MAINTENANCE_SWEEP_SIZE,
      normal: TIER_PRESETS.normal.depth?.sweepSize,
      heavy: TIER_PRESETS.heavy.depth?.sweepSize,
    },
  },
};

/** The value of every knob, as intent. */
export interface KnobValues {
  dreaming: boolean;
  learnEvery: string;
  linkRelationships: boolean;
  tidyUp: { enabled: boolean; every: string; mode: MaintenanceMode };
  /** Missing while feedback analysis is not set up. */
  analyzeFeedbackEvery?: string;
}

/** The parts of an AI index the knobs are read from. */
export interface KnobSource {
  dreaming?: AiIndexDreamingConfig;
  feedback_analysis?: { enabled: boolean; schedule?: { interval: string } };
  run_automations?: Pick<AiIndexRunAutomations, 'link_relationships'>;
}

/** Reads the knob values an AI index's document holds, with defaults filled in. */
export const knobValuesOf = ({
  dreaming,
  feedback_analysis: feedback,
  run_automations: runAutomations,
}: KnobSource): KnobValues => {
  const maintenance = maintenanceConfigOf(dreaming?.maintenance);
  return {
    dreaming: dreaming?.enabled === true,
    learnEvery: dreaming?.schedule?.interval ?? DEFAULT_DREAMING_INTERVAL,
    linkRelationships: runAutomations?.link_relationships ?? true,
    tidyUp: {
      enabled: maintenance.enabled,
      every: maintenance.schedule.interval,
      mode: maintenance.mode,
    },
    ...(feedback?.enabled && {
      analyzeFeedbackEvery: feedback.schedule?.interval ?? DEFAULT_FEEDBACK_ANALYSIS_INTERVAL,
    }),
  };
};

/** Whether two schedule intervals are the same, so `24h` equals `1d`. */
export const sameInterval = (a: string | undefined, b: string | undefined): boolean => {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  const minutesA = parseIntervalMinutes(a);
  const minutesB = parseIntervalMinutes(b);
  return minutesA !== undefined && minutesB !== undefined ? minutesA === minutesB : a === b;
};

/** One setting a tier would overwrite. */
export interface OverwriteRow {
  knob: KnobId;
  /** The value now, as text. */
  now: string;
  /** The value the tier writes, as text. */
  after: string;
}

/** A setting that is off, in the table of settings a tier changes. */
export const offText = (): string =>
  i18n.translate('xpack.contextEngine.runSettings.value.off', { defaultMessage: 'Off' });

/** A setting that is on, in the table of settings a tier changes. */
export const onText = (): string =>
  i18n.translate('xpack.contextEngine.runSettings.value.on', { defaultMessage: 'On' });

/** Tidy up at an interval, in the table of settings a tier changes. */
export const tidyIntervalText = (interval: string | undefined): string =>
  i18n.translate('xpack.contextEngine.runSettings.value.every', {
    defaultMessage: 'Every {interval}',
    values: { interval: interval ?? DEFAULT_MAINTENANCE_INTERVAL },
  });

const tidyText = (tidy: { enabled: boolean; every?: string }): string =>
  tidy.enabled ? tidyIntervalText(tidy.every) : offText();

/**
 * The settings a tier changes from the values an AI index holds. `mixed` is the Learn every of
 * workflows that disagree, if they do.
 */
export const overwritesOfTier = (
  tier: BudgetTier,
  values: KnobValues,
  { mixedLearnEvery }: { mixedLearnEvery?: string } = {}
): OverwriteRow[] => {
  const preset = TIER_PRESETS[tier];
  const rows: OverwriteRow[] = [];
  if (mixedLearnEvery !== undefined || !sameInterval(values.learnEvery, preset.learnEvery)) {
    rows.push({
      knob: 'learn_every',
      now: mixedLearnEvery ?? values.learnEvery,
      after: preset.learnEvery,
    });
  }
  // Link relationships is part of every tier, and a tier switch turns it on, but it is not a
  // setting the user compares or edits, so it is neither listed nor a reason for Custom.
  const tidyDiffers =
    values.tidyUp.enabled !== preset.tidyUp.enabled ||
    (preset.tidyUp.enabled && !sameInterval(values.tidyUp.every, preset.tidyUp.every));
  if (tidyDiffers) {
    rows.push({
      knob: 'tidy_up',
      now: tidyText(values.tidyUp),
      after: tidyText(preset.tidyUp),
    });
  }
  if (
    values.analyzeFeedbackEvery !== undefined &&
    !sameInterval(values.analyzeFeedbackEvery, preset.analyzeFeedbackEvery)
  ) {
    rows.push({
      knob: 'analyze_feedback_every',
      now: values.analyzeFeedbackEvery,
      after: preset.analyzeFeedbackEvery,
    });
  }
  return rows;
};

/** The first tier whose settings the knob values equal, if any. */
export const matchTier = (values: KnobValues): BudgetTier | undefined =>
  BUDGET_TIERS.find((tier) => overwritesOfTier(tier, values).length === 0);

/**
 * What an AI index's budget reads as. A stored tier that its settings still equal is that tier.
 * Settings that differ, an automation changed from its row or an automation disabled outside the
 * page (`deviates`) make the budget Custom, based on the stored tier. With no stored tier the
 * settings are matched to a tier, else Custom based on Normal.
 */
export const budgetOf = ({
  stored,
  values,
  deviates,
}: {
  stored: Pick<AiIndexRunAutomations, 'budget' | 'based_on'> | undefined;
  values: KnobValues;
  deviates: boolean;
}): { budget: Budget; basedOn?: BudgetTier } => {
  const storedBudget = stored?.budget;
  if (storedBudget === 'custom') {
    return { budget: 'custom', basedOn: stored?.based_on ?? DEFAULT_BASED_ON_TIER };
  }
  if (storedBudget !== undefined) {
    return !deviates && overwritesOfTier(storedBudget, values).length === 0
      ? { budget: storedBudget }
      : { budget: 'custom', basedOn: storedBudget };
  }
  const matched = deviates ? undefined : matchTier(values);
  return matched
    ? { budget: matched }
    : { budget: 'custom', basedOn: stored?.based_on ?? DEFAULT_BASED_ON_TIER };
};

/** The interval text for a number of minutes: `7d` for whole weeks, `6h` for whole hours, else minutes. */
export const minutesToInterval = (minutes: number): string => {
  if (minutes % 10080 === 0) {
    return `${minutes / 1440}d`;
  }
  if (minutes % 60 === 0) {
    return `${minutes / 60}h`;
  }
  return `${minutes}m`;
};
