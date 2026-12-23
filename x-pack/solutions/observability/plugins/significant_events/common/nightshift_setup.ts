/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The automatic Nightshift setup: an agent finds the space's data sources and adds them as
 * Nightshift sources, then knowledge indicator generation starts for each new source. The state
 * lives on the server, so the setup goes on when the user leaves the page.
 */

export type NightshiftSetupStatus = 'not_started' | 'running' | 'completed' | 'failed';

export type NightshiftSetupStepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

/** Why a step failed, so the UI can say what to do about it. */
export type NightshiftSetupErrorCode =
  | 'no_model'
  | 'agent_builder_unavailable'
  | 'paused'
  | 'invalid_agent_answer'
  | 'interrupted'
  | 'failed';

export interface NightshiftSetupError {
  code: NightshiftSetupErrorCode;
  message: string;
}

export interface NightshiftSetupDiscoveryStep {
  status: NightshiftSetupStepStatus;
  error?: NightshiftSetupError;
  /** Sources the agent proposed that passed validation. */
  proposedCount: number;
  /** Proposals dropped because the space already has a source with the same query. */
  duplicateCount: number;
  createdSourceIds: string[];
  /** Proposals that could not be created, with the reason. */
  rejected: Array<{ title: string; reason: string }>;
}

export interface NightshiftSetupGenerationStep {
  status: NightshiftSetupStepStatus;
  error?: NightshiftSetupError;
  /** Sources whose knowledge indicator generation was started. */
  scheduledSourceIds: string[];
  failedSourceIds: string[];
}

export interface NightshiftSetupState {
  status: NightshiftSetupStatus;
  startedAt?: string;
  /** Moved on every step change; a running setup that stops moving is reported as interrupted. */
  updatedAt?: string;
  discovery: NightshiftSetupDiscoveryStep;
  generation: NightshiftSetupGenerationStep;
}

/** A running setup that has not moved for this long was lost, for example to a restart. */
export const NIGHTSHIFT_SETUP_STALE_AFTER_MS = 20 * 60 * 1000;

export const createInitialNightshiftSetupState = (): NightshiftSetupState => ({
  status: 'not_started',
  discovery: {
    status: 'pending',
    proposedCount: 0,
    duplicateCount: 0,
    createdSourceIds: [],
    rejected: [],
  },
  generation: { status: 'pending', scheduledSourceIds: [], failedSourceIds: [] },
});
