/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  dreamingBuildsAnything,
  isDreamingConfigured,
  maintenanceConfigOf,
  validateDreamingConfig,
  type AiIndexDreamingConfig,
  type DreamingMaintenanceConfig,
} from '../../common/dreaming';
import { DEFAULT_FEEDBACK_ANALYSIS_INTERVAL } from '../../common/constants';
import type { AiIndexFeedbackAnalysis, AiIndexItem } from '../../common/http_api/ai_indices';
import type { PutRunSettingsRequest } from '../../common/http_api/run_settings';
import {
  DEFAULT_BASED_ON_TIER,
  LEARN_EVERY_TARGETS,
  TIER_PRESETS,
  knobValuesOf,
  matchTier,
  offText,
  onText,
  overwritesOfTier,
  type AiIndexRunAutomations,
  sameInterval,
  type BudgetTier,
  type ManagedAutomationKind,
  type OverwriteRow,
} from '../../common/run_settings_model';
import {
  validateDreamingInterval,
  validateFeedbackAnalysisInterval,
  validateSignalWindowCoversInterval,
} from '../../common/validation';
import type { RunSettingsIntentPatch } from '../ai_indices/service';
import { RunSettingsValidationError } from './errors';

export interface RunSettingsPlan {
  patch: RunSettingsIntentPatch;
  /** `intent` sets every interval from the document; `preserve` only the ones that changed. */
  mode: 'intent' | 'preserve';
  /** Intervals to apply to an automation whether or not its intent changed. */
  intervalOverrides: Partial<Record<ManagedAutomationKind, string>>;
}

/** Writes a tier's values into a dreaming config. Depth falls back to the defaults for Light. */
export const applyTierToDreaming = (
  dreaming: AiIndexDreamingConfig,
  tier: BudgetTier
): AiIndexDreamingConfig => {
  const preset = TIER_PRESETS[tier];
  const builds = dreamingBuildsAnything(dreaming);
  const {
    neighbors: _neighbors,
    sweep_size: _sweepSize,
    ...maintenance
  } = dreaming.maintenance ?? {
    enabled: false,
  };
  const nextMaintenance: DreamingMaintenanceConfig = {
    ...maintenance,
    enabled: preset.tidyUp.enabled && builds,
    ...(preset.tidyUp.every !== undefined && { schedule: { interval: preset.tidyUp.every } }),
    ...(preset.depth && {
      neighbors: preset.depth.neighbors,
      sweep_size: preset.depth.sweepSize,
    }),
  };
  return {
    ...dreaming,
    enabled: builds ? true : dreaming.enabled,
    schedule: { interval: preset.learnEvery },
    maintenance: nextMaintenance,
  };
};

/** Writes the maintenance depth of a tier, which Custom has no setting for, into a dreaming config. */
const applyTierDepth = (
  dreaming: AiIndexDreamingConfig,
  tier: BudgetTier
): AiIndexDreamingConfig => {
  const {
    neighbors: _neighbors,
    sweep_size: _sweepSize,
    ...maintenance
  } = dreaming.maintenance ?? { enabled: false };
  const { depth } = TIER_PRESETS[tier];
  return {
    ...dreaming,
    maintenance: {
      ...maintenance,
      ...(depth && { neighbors: depth.neighbors, sweep_size: depth.sweepSize }),
    },
  };
};

const withoutBasedOn = ({
  based_on: _basedOn,
  feedback_kept_interval: _kept,
  ...rest
}: AiIndexRunAutomations): AiIndexRunAutomations => rest;

const withoutBasedOnKept = ({
  feedback_kept_interval: _kept,
  ...rest
}: AiIndexRunAutomations): AiIndexRunAutomations => rest;

const storedTierOf = (aiIndex: AiIndexItem): BudgetTier | undefined => {
  const { budget, based_on: basedOn } = aiIndex.run_automations ?? {};
  if (budget === 'custom') {
    return basedOn;
  }
  return budget ?? matchTier(knobValuesOf(aiIndex));
};

/** The settings a tier would change from what the AI index holds, for the confirm step. */
export const overwritesOf = (
  aiIndex: AiIndexItem,
  tier: BudgetTier,
  mixedLearnEvery: string | undefined
): OverwriteRow[] => {
  const dreamingSetUp = isDreamingConfigured(aiIndex.dreaming);
  const rows = dreamingSetUp
    ? overwritesOfTier(tier, knobValuesOf(aiIndex), {
        ...(mixedLearnEvery !== undefined && { mixedLearnEvery }),
      })
    : [];
  const dreamingOff =
    dreamingSetUp && aiIndex.dreaming?.enabled !== true && canDreamOf(aiIndex.dreaming);
  const withDreaming: OverwriteRow[] = dreamingOff
    ? [{ knob: 'dreaming', now: offText(), after: onText() }, ...rows]
    : rows;
  const feedback = aiIndex.feedback_analysis;
  if (!dreamingSetUp && feedback?.enabled) {
    return overwritesOfTier(tier, knobValuesOf(aiIndex)).filter(
      ({ knob }) => knob === 'analyze_feedback_every'
    );
  }
  return withDreaming;
};

/**
 * Why a tier cannot be applied as it is, or `undefined`: feedback analysis whose signal window
 * does not cover the interval the tier sets.
 */
export const tierBlockedReason = (aiIndex: AiIndexItem, tier: BudgetTier): string | undefined => {
  if (!aiIndex.feedback_analysis?.enabled) {
    return undefined;
  }
  try {
    assertFeedbackWindowCovers(aiIndex.feedback_analysis, TIER_PRESETS[tier].analyzeFeedbackEvery);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const canDreamOf = (dreaming: AiIndexDreamingConfig | undefined): boolean =>
  dreaming !== undefined && dreamingBuildsAnything(dreaming);

/**
 * The signal window of feedback analysis has to cover its interval, as the feedback analysis API
 * demands, or signals between runs are never analyzed.
 */
export const assertFeedbackWindowCovers = (
  feedback: AiIndexFeedbackAnalysis | undefined,
  interval: string
) => {
  if (!feedback?.signal_time_range) {
    return;
  }
  const error = validateSignalWindowCoversInterval(interval, feedback.signal_time_range);
  if (error) {
    throw new RunSettingsValidationError(error);
  }
};

const assertDreamingConfigValid = (dreaming: AiIndexDreamingConfig) => {
  const error = validateDreamingConfig(dreaming);
  if (error) {
    throw new RunSettingsValidationError(error);
  }
};

/** Turns a run settings request into what to write to the AI index and how to apply it. */
export const planRunSettings = (
  current: AiIndexItem,
  body: PutRunSettingsRequest
): RunSettingsPlan => {
  const { budget, knobs } = body;
  const runAutomations = current.run_automations ?? {};
  const dreamingSetUp = isDreamingConfigured(current.dreaming);
  const feedback = current.feedback_analysis;

  if (body.budget_only === true && budget !== undefined && budget !== 'custom') {
    const preset = TIER_PRESETS[budget].analyzeFeedbackEvery;
    const keptInterval = feedback?.schedule?.interval ?? DEFAULT_FEEDBACK_ANALYSIS_INTERVAL;
    const keeps =
      !dreamingSetUp && feedback?.enabled === true && !sameInterval(keptInterval, preset);
    return {
      patch: {
        run_automations: {
          ...withoutBasedOn(runAutomations),
          budget,
          ...(keeps && { feedback_kept_interval: keptInterval }),
        },
      },
      mode: 'preserve',
      intervalOverrides: {},
    };
  }

  if (budget !== undefined && budget !== 'custom' && knobs === undefined) {
    const patch: RunSettingsIntentPatch = {
      run_automations: { ...withoutBasedOn(runAutomations), budget },
    };
    if (dreamingSetUp && current.dreaming) {
      const dreaming = applyTierToDreaming(current.dreaming, budget);
      assertDreamingConfigValid(dreaming);
      patch.dreaming = dreaming;
      patch.run_automations = {
        ...patch.run_automations,
        link_relationships: TIER_PRESETS[budget].linkRelationships,
      };
    }
    if (feedback?.enabled) {
      const interval = TIER_PRESETS[budget].analyzeFeedbackEvery;
      assertFeedbackWindowCovers(feedback, interval);
      patch.feedback_analysis = { ...feedback, schedule: { interval } };
    }
    return { patch, mode: 'intent', intervalOverrides: {} };
  }

  const patch: RunSettingsIntentPatch = {};
  const overrides: Partial<Record<ManagedAutomationKind, string>> = {};
  let dreaming: AiIndexDreamingConfig | undefined = current.dreaming;
  let nextRunAutomations: AiIndexRunAutomations = { ...runAutomations };
  let nextFeedback: AiIndexFeedbackAnalysis | undefined = feedback;

  const requireDreaming = (knob: string): AiIndexDreamingConfig => {
    if (!dreaming || !dreamingSetUp) {
      throw new RunSettingsValidationError(`Set up dreaming before changing '${knob}'.`);
    }
    return dreaming;
  };

  if (knobs?.dreaming !== undefined) {
    const next = requireDreaming('dreaming');
    if (knobs.dreaming && !dreamingBuildsAnything(next)) {
      throw new RunSettingsValidationError(
        'Dreaming needs at least one fact or entity type before it can be turned on.'
      );
    }
    dreaming = { ...next, enabled: knobs.dreaming };
  }
  if (knobs?.learn_every !== undefined) {
    const error = validateDreamingInterval(knobs.learn_every);
    if (error) {
      throw new RunSettingsValidationError(`Learn every: ${error}`);
    }
    dreaming = { ...requireDreaming('learn_every'), schedule: { interval: knobs.learn_every } };
    for (const kind of LEARN_EVERY_TARGETS) {
      overrides[kind] = knobs.learn_every;
    }
  }
  if (knobs?.link_relationships !== undefined) {
    requireDreaming('link_relationships');
    nextRunAutomations = { ...nextRunAutomations, link_relationships: knobs.link_relationships };
  }
  if (knobs?.tidy_up !== undefined) {
    const base = requireDreaming('tidy_up');
    const { enabled, every, mode } = knobs.tidy_up;
    if (every !== undefined) {
      const error = validateDreamingInterval(every);
      if (error) {
        throw new RunSettingsValidationError(`Tidy up: ${error}`);
      }
      overrides.tidy_up = every;
    }
    const resolved = maintenanceConfigOf(base.maintenance);
    dreaming = {
      ...base,
      maintenance: {
        ...base.maintenance,
        enabled: enabled ?? resolved.enabled,
        mode: mode ?? resolved.mode,
        schedule: { interval: every ?? resolved.schedule.interval },
      },
    };
  }
  if (knobs?.analyze_feedback_every !== undefined) {
    if (!feedback?.enabled) {
      throw new RunSettingsValidationError('Feedback analysis is not set up.');
    }
    const error = validateFeedbackAnalysisInterval(knobs.analyze_feedback_every);
    if (error) {
      throw new RunSettingsValidationError(`Analyze feedback every: ${error}`);
    }
    assertFeedbackWindowCovers(feedback, knobs.analyze_feedback_every);
    nextRunAutomations = withoutBasedOnKept(nextRunAutomations);
    nextFeedback = { ...feedback, schedule: { interval: knobs.analyze_feedback_every } };
    overrides.feedback_analysis = knobs.analyze_feedback_every;
  }

  // Custom that starts from another tier than the stored one carries that tier's depth, as
  // saving the tier first and customizing it afterwards does. Without a stored budget the
  // settings are the AI index's own, depth included, and are left alone.
  if (
    budget === 'custom' &&
    body.based_on !== undefined &&
    runAutomations.budget !== undefined &&
    body.based_on !== storedTierOf(current) &&
    dreaming &&
    dreamingSetUp
  ) {
    dreaming = applyTierDepth(dreaming, body.based_on);
  }

  if (dreaming && dreaming !== current.dreaming) {
    assertDreamingConfigValid(dreaming);
    patch.dreaming = dreaming;
  }
  if (nextFeedback !== feedback && nextFeedback) {
    patch.feedback_analysis = nextFeedback;
  }

  const hasKnobs = knobs !== undefined && Object.keys(knobs).length > 0;
  if (hasKnobs || budget === 'custom') {
    const basedOn =
      body.based_on ??
      (runAutomations.budget === 'custom' ? runAutomations.based_on : undefined) ??
      storedTierOf(current) ??
      DEFAULT_BASED_ON_TIER;
    patch.run_automations = { ...nextRunAutomations, budget: 'custom', based_on: basedOn };
  } else if (nextRunAutomations !== runAutomations) {
    patch.run_automations = nextRunAutomations;
  }
  return { patch, mode: 'preserve', intervalOverrides: overrides };
};

/**
 * The first save of a dreaming config on an AI index that never set dreaming up takes the stored
 * budget tier's values for what the config leaves out, so first setup lands on the chosen tier.
 */
export const applyBudgetOnFirstSetup = (
  current: AiIndexItem | undefined,
  config: AiIndexDreamingConfig
): { dreaming: AiIndexDreamingConfig; runAutomations?: AiIndexRunAutomations } => {
  const tier = current?.run_automations?.budget;
  if (
    !current ||
    isDreamingConfigured(current.dreaming) ||
    !isDreamingConfigured(config) ||
    tier === undefined ||
    tier === 'custom'
  ) {
    return { dreaming: config };
  }
  const tiered = applyTierToDreaming(config, tier);
  return {
    dreaming: {
      ...config,
      ...(config.schedule === undefined && { schedule: tiered.schedule }),
      ...(config.maintenance === undefined && { maintenance: tiered.maintenance }),
    },
    runAutomations: {
      ...current.run_automations,
      link_relationships: TIER_PRESETS[tier].linkRelationships,
    },
  };
};
