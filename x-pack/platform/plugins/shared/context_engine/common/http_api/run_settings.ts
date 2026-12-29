/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MaintenanceMode } from '../dreaming';
import type {
  Budget,
  BudgetTier,
  ManagedAutomationKind,
  Mixed,
  OverwriteRow,
} from '../run_settings_model';

export type KnobAvailability = 'available' | 'disabled' | 'hidden';

export interface KnobState<T> {
  value: T;
  /**
   * `hidden`: it does not apply, for example memory is off. `disabled`: it applies once something
   * is set up, for example dreaming.
   */
  available: KnobAvailability;
  /** Why a `disabled` knob is. */
  reason?: string;
}

export interface MixedSource {
  kind: ManagedAutomationKind;
  /** Interval the automation runs at, such as `6h`. */
  interval: string;
}

export interface LearnEveryKnobState extends KnobState<string | Mixed> {
  /** The interval of each automation Learn every sets, when they differ. */
  mixed_sources?: MixedSource[];
}

export interface TidyUpValue {
  enabled: boolean;
  every: string;
  mode: MaintenanceMode;
}

export interface RunSettingsKnobs {
  dreaming: KnobState<boolean>;
  learn_every: LearnEveryKnobState;
  link_relationships: KnobState<boolean>;
  tidy_up: KnobState<TidyUpValue>;
  /** Hidden while feedback analysis is not set up. */
  analyze_feedback_every: KnobState<string | null>;
}

export type RunSettingsWorkflowOwner = 'managed' | 'custom' | 'template';

/** One automation of the AI index, as the Automations rows show it. */
export interface RunSettingsWorkflow {
  workflow_id: string;
  name: string;
  owner: RunSettingsWorkflowOwner;
  /** Set for a managed automation. */
  kind?: ManagedAutomationKind;
  /** Whether the workflow runs on a schedule. A manual one has no interval. */
  scheduled: boolean;
  /** The interval it runs at, such as `24h`. */
  interval?: string;
  enabled: boolean;
  /** An invalid workflow is shown as invalid and never counted as paused. */
  valid: boolean;
  /** Its interval differs from what the settings say it should be. Managed automations only. */
  edited: boolean;
  /** Its interval is set by the budget. */
  budget_controlled: boolean;
}

export type RunSettingsStatus = 'active' | 'paused' | 'partly_paused' | 'no_automations';
export type DreamingRunStatus = 'active' | 'paused' | 'partly_paused' | 'not_set_up';

export interface PausedAutomation {
  workflow_id: string;
  name: string;
  kind?: ManagedAutomationKind;
}

export interface RunSettingsPause {
  paused: boolean;
  paused_at?: string;
  paused_by?: string;
  resumed_at?: string;
  resumed_by?: string;
}

/** Response of `GET /internal/context_engine/ai_index/{aiIndexId}/run_settings`. */
export interface RunSettingsResponse {
  budget: Budget;
  /** The tier a Custom budget started from. */
  based_on?: BudgetTier;
  knobs: RunSettingsKnobs;
  pause: RunSettingsPause;
  status: RunSettingsStatus;
  /** The state of the dreaming automations alone. */
  dreaming_status: DreamingRunStatus;
  counts: { active_managed: number; active_custom: number; paused: number };
  /** Automations disabled outside this page while Run automations is on. */
  paused_automations: PausedAutomation[];
  workflows: RunSettingsWorkflow[];
  memory_enabled: boolean;
}

export interface PutRunSettingsKnobs {
  dreaming?: boolean;
  learn_every?: string;
  link_relationships?: boolean;
  tidy_up?: { enabled?: boolean; every?: string; mode?: MaintenanceMode };
  analyze_feedback_every?: string;
}

/**
 * Body of `PUT .../run_settings`. A tier writes its preset. Knobs write the values they carry and
 * make the budget Custom, based on the tier it was on.
 */
export interface PutRunSettingsRequest {
  /**
   * Only store the budget, and change nothing else: the automatic write of the first dreaming
   * save, which must not move an automation that already runs at its own interval.
   */
  budget_only?: boolean;
  budget?: Budget;
  based_on?: BudgetTier;
  knobs?: PutRunSettingsKnobs;
}

export interface PutRunSettingsResponse extends RunSettingsResponse {
  /** Steps that could not be applied to the workflows; what was written to the settings stays. */
  warnings: string[];
}

/** Response of `PUT .../run_settings?dry_run=true`: what the budget would overwrite. */
export interface DryRunRunSettingsResponse {
  overwrites: OverwriteRow[];
  /** Why the tier cannot be applied as it is, for example a signal window too short for it. */
  blocked_reason?: string;
}

export interface PutRunSettingsWorkflowRequest {
  /** The interval to run at, such as `6h`. */
  interval: string;
}
