/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { dreamingBuildsAnything, isDreamingConfigured } from '../../common/dreaming';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import type {
  DreamingRunStatus,
  KnobAvailability,
  PausedAutomation,
  RunSettingsKnobs,
  RunSettingsResponse,
  RunSettingsStatus,
  RunSettingsWorkflow,
} from '../../common/http_api/run_settings';
import {
  LEARN_EVERY_TARGETS,
  MIXED,
  budgetOf,
  knobValuesOf,
  minutesToInterval,
  sameInterval,
  type KnobValues,
  type ManagedAutomationKind,
} from '../../common/run_settings_model';
import { intervalOfObservation, type WorkflowObservation } from './workflow_state';

const DREAMING_KINDS: readonly ManagedAutomationKind[] = [
  'dreaming',
  'transcript_dreaming',
  'relationships',
  'tidy_up',
];

/** The interval the settings say a managed automation runs at. */
const intentIntervalOf = (kind: ManagedAutomationKind, values: KnobValues): string | undefined => {
  if (kind === 'feedback_analysis') {
    return values.analyzeFeedbackEvery;
  }
  return kind === 'tidy_up' ? values.tidyUp.every : values.learnEvery;
};

const toRow = (observation: WorkflowObservation, values: KnobValues): RunSettingsWorkflow => {
  const interval = intervalOfObservation(observation);
  const intent = observation.kind ? intentIntervalOf(observation.kind, values) : undefined;
  const edited =
    observation.owner === 'managed' &&
    observation.valid &&
    interval !== undefined &&
    !sameInterval(interval, intent);
  return {
    workflow_id: observation.workflowId,
    name: observation.name,
    owner: observation.owner,
    ...(observation.kind && { kind: observation.kind }),
    scheduled: observation.scheduled,
    ...(interval !== undefined && { interval }),
    enabled: observation.enabled,
    valid: observation.valid,
    edited,
    budget_controlled: observation.owner === 'managed' && !edited,
  };
};

/** Derives what the run settings API returns from the document and the installed workflows. */
export const buildRunSettings = ({
  aiIndex,
  observations,
  memoryEnabled,
}: {
  aiIndex: AiIndexItem;
  observations: readonly WorkflowObservation[];
  memoryEnabled: boolean;
}): RunSettingsResponse => {
  const values = knobValuesOf(aiIndex);
  const runAutomations = aiIndex.run_automations;
  const dreamingSetUp = isDreamingConfigured(aiIndex.dreaming);
  const dreamingOn = aiIndex.dreaming?.enabled === true;
  const paused = runAutomations?.paused === true;

  const rows = observations.map((observation) => toRow(observation, values));
  const learnRows = rows.filter(
    (row) => row.kind !== undefined && LEARN_EVERY_TARGETS.includes(row.kind) && row.interval
  );
  const learnMinutes = new Set(
    observations
      .filter((o) => o.kind !== undefined && LEARN_EVERY_TARGETS.includes(o.kind))
      .map((o) => o.intervalMinutes)
  );
  const mixed = learnRows.length > 1 && learnMinutes.size > 1;

  const pausedRows = rows.filter((row) => row.valid && !row.enabled);
  const partlyPaused = paused ? [] : pausedRows;
  const edited = rows.some((row) => row.edited);
  const dreamingOff = dreamingSetUp && !dreamingOn;
  const deviates = edited || partlyPaused.length > 0 || dreamingOff;
  // An interval of feedback analysis that dreaming was set up beside, and left alone, is not a
  // change from the tier.
  const comparedValues: KnobValues =
    runAutomations?.feedback_kept_interval !== undefined &&
    sameInterval(values.analyzeFeedbackEvery, runAutomations.feedback_kept_interval)
      ? { ...values, analyzeFeedbackEvery: undefined }
      : values;
  const { budget, basedOn } = dreamingSetUp
    ? budgetOf({ stored: runAutomations, values: comparedValues, deviates })
    : { budget: runAutomations?.budget ?? ('normal' as const), basedOn: runAutomations?.based_on };

  const availability = (
    applies: boolean,
    { needsDreamingOn = false }: { needsDreamingOn?: boolean } = {}
  ): { available: KnobAvailability; reason?: string } => {
    if (!memoryEnabled || !applies) {
      return { available: 'hidden' };
    }
    if (!dreamingSetUp) {
      return {
        available: 'disabled',
        reason: i18n.translate('xpack.contextEngine.runSettings.reason.notSetUp', {
          defaultMessage: 'Dreaming is not set up yet.',
        }),
      };
    }
    if (needsDreamingOn && !dreamingOn) {
      return {
        available: 'disabled',
        reason: i18n.translate('xpack.contextEngine.runSettings.reason.off', {
          defaultMessage: 'Dreaming is off.',
        }),
      };
    }
    return { available: 'available' };
  };
  // Without an installed feedback analysis workflow there is nothing for the knob to set, for
  // example when workflows management is not available to schedule it.
  const feedbackSetUp =
    aiIndex.feedback_analysis?.enabled === true &&
    observations.some(({ kind }) => kind === 'feedback_analysis');
  const knobs: RunSettingsKnobs = {
    dreaming: { value: values.dreaming, ...availability(true) },
    learn_every: {
      value: mixed ? MIXED : values.learnEvery,
      ...(mixed && {
        mixed_sources: learnRows.flatMap(({ kind, interval }) =>
          kind && interval ? [{ kind, interval }] : []
        ),
      }),
      ...availability(true, { needsDreamingOn: true }),
    },
    link_relationships: {
      value: values.linkRelationships,
      ...availability(true, { needsDreamingOn: true }),
    },
    tidy_up: { value: values.tidyUp, ...availability(true, { needsDreamingOn: true }) },
    analyze_feedback_every: {
      value: values.analyzeFeedbackEvery ?? null,
      available: feedbackSetUp ? 'available' : 'hidden',
    },
  };

  const status: RunSettingsStatus =
    rows.length === 0
      ? 'no_automations'
      : paused
        ? 'paused'
        : partlyPaused.length > 0
          ? 'partly_paused'
          : 'active';
  const dreamingStatus: DreamingRunStatus = !dreamingSetUp
    ? 'not_set_up'
    : paused || dreamingOff
      ? 'paused'
      : partlyPaused.some(({ kind }) => kind !== undefined && DREAMING_KINDS.includes(kind))
        ? 'partly_paused'
        : 'active';

  const active = rows.filter((row) => row.valid && row.enabled);
  return {
    budget,
    ...(basedOn && { based_on: basedOn }),
    knobs,
    pause: {
      paused,
      ...(runAutomations?.paused_at && { paused_at: runAutomations.paused_at }),
      ...(runAutomations?.paused_by && { paused_by: runAutomations.paused_by }),
      ...(runAutomations?.resumed_at && { resumed_at: runAutomations.resumed_at }),
      ...(runAutomations?.resumed_by && { resumed_by: runAutomations.resumed_by }),
    },
    status,
    dreaming_status: dreamingStatus,
    counts: {
      active_managed: active.filter((row) => row.owner === 'managed').length,
      active_custom: active.filter((row) => row.owner !== 'managed').length,
      paused: pausedRows.length,
    },
    paused_automations: partlyPaused.map(
      ({ workflow_id: workflowId, name, kind }): PausedAutomation => ({
        workflow_id: workflowId,
        name,
        ...(kind && { kind }),
      })
    ),
    workflows: rows,
    memory_enabled: memoryEnabled,
  };
};

/** The text of a Mixed Learn every, such as `Mixed (6h, 24h)`. */
export const mixedLearnEveryText = (
  observations: readonly WorkflowObservation[]
): string | undefined => {
  const minutes = [
    ...new Set(
      observations
        .filter((o) => o.kind !== undefined && LEARN_EVERY_TARGETS.includes(o.kind))
        .map((o) => o.intervalMinutes)
        .filter((m): m is number => m !== undefined)
    ),
  ].sort((a, b) => a - b);
  return minutes.length > 1
    ? i18n.translate('xpack.contextEngine.runSettings.value.mixed', {
        defaultMessage: 'Mixed ({intervals})',
        values: { intervals: minutes.map(minutesToInterval).join(', ') },
      })
    : undefined;
};

/** Whether dreaming builds anything, so its knobs can be turned on. */
export const canDream = (aiIndex: AiIndexItem): boolean =>
  aiIndex.dreaming !== undefined && dreamingBuildsAnything(aiIndex.dreaming);
