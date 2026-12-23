/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers, type SavedObjectsClientContract } from '@kbn/core/server';
import {
  NIGHTSHIFT_SETUP_STALE_AFTER_MS,
  createInitialNightshiftSetupState,
  type NightshiftSetupErrorCode,
  type NightshiftSetupState,
  type NightshiftSetupStatus,
  type NightshiftSetupStepStatus,
} from '../../../common/nightshift_setup';
import {
  NIGHTSHIFT_SETUP_STATE_SO_ID,
  NIGHTSHIFT_SETUP_STATE_SO_TYPE,
  type NightshiftSetupStateAttributes,
} from './saved_object';

const STATUSES: readonly NightshiftSetupStatus[] = [
  'not_started',
  'running',
  'completed',
  'failed',
];
const STEP_STATUSES: readonly NightshiftSetupStepStatus[] = [
  'pending',
  'running',
  'completed',
  'failed',
  'skipped',
];
const ERROR_CODES: readonly NightshiftSetupErrorCode[] = [
  'no_model',
  'agent_builder_unavailable',
  'paused',
  'invalid_agent_answer',
  'interrupted',
  'failed',
];

const oneOf = <T extends string>(values: readonly T[], value: string, fallback: T): T =>
  (values as readonly string[]).includes(value) ? (value as T) : fallback;

const toError = (error: { code: string; message: string } | undefined) =>
  error ? { code: oneOf(ERROR_CODES, error.code, 'failed'), message: error.message } : undefined;

/** Narrows a stored document to the state the API serves. Unknown statuses read as failed. */
export const toNightshiftSetupState = (
  attributes: NightshiftSetupStateAttributes
): NightshiftSetupState => ({
  status: oneOf(STATUSES, attributes.status, 'failed'),
  startedAt: attributes.startedAt,
  updatedAt: attributes.updatedAt,
  discovery: {
    ...attributes.discovery,
    status: oneOf(STEP_STATUSES, attributes.discovery.status, 'failed'),
    error: toError(attributes.discovery.error),
  },
  generation: {
    ...attributes.generation,
    status: oneOf(STEP_STATUSES, attributes.generation.status, 'failed'),
    error: toError(attributes.generation.error),
  },
});

const INTERRUPTED_MESSAGE =
  'The setup stopped before it finished, for example because Kibana restarted. Run it again to continue; it skips what already exists.';

/**
 * A running state that stopped moving is not running anymore: the process that held it is gone.
 * Reporting it as failed lets the user start again instead of waiting for it forever.
 */
export const withStaleRunFailed = (
  state: NightshiftSetupState,
  now: number
): NightshiftSetupState => {
  if (state.status !== 'running') return state;
  const updatedAt = state.updatedAt ? Date.parse(state.updatedAt) : 0;
  if (now - updatedAt < NIGHTSHIFT_SETUP_STALE_AFTER_MS) return state;
  const error = { code: 'interrupted' as const, message: INTERRUPTED_MESSAGE };
  const failStep = <T extends { status: NightshiftSetupStepStatus; error?: unknown }>(
    step: T
  ): T =>
    step.status === 'running' || step.status === 'pending'
      ? { ...step, status: 'failed', error }
      : step;
  return {
    ...state,
    status: 'failed',
    discovery: failStep(state.discovery),
    generation: failStep(state.generation),
  };
};

export interface NightshiftSetupStateStore {
  /** The stored state, or the initial one for a space that never ran the setup. */
  get(): Promise<NightshiftSetupState>;
  /**
   * Starts a run: writes `next` only if no other run holds the space. Uses saved-object optimistic
   * concurrency (create without overwrite, or update with the read version), so two nodes cannot
   * both win. A conflict, or a state that is already running, returns the stored state unclaimed.
   */
  claim(next: NightshiftSetupState): Promise<{ claimed: boolean; state: NightshiftSetupState }>;
  /** Overwrites the state, stamping `updatedAt`. Only the run that holds the claim calls it. */
  put(state: NightshiftSetupState): Promise<NightshiftSetupState>;
}

export const createNightshiftSetupStateStore = ({
  getSoClient,
  now = () => Date.now(),
}: {
  /** A client for the setup state type of the request's space. */
  getSoClient: () => SavedObjectsClientContract;
  now?: () => number;
}): NightshiftSetupStateStore => ({
  async get() {
    try {
      const so = await getSoClient().get<NightshiftSetupStateAttributes>(
        NIGHTSHIFT_SETUP_STATE_SO_TYPE,
        NIGHTSHIFT_SETUP_STATE_SO_ID
      );
      return withStaleRunFailed(toNightshiftSetupState(so.attributes), now());
    } catch (error) {
      if (error instanceof Error && SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return createInitialNightshiftSetupState();
      }
      throw error;
    }
  },
  async claim(next) {
    const client = getSoClient();
    const stamped = { ...next, updatedAt: new Date(now()).toISOString() };
    let version: string | undefined;
    try {
      const so = await client.get<NightshiftSetupStateAttributes>(
        NIGHTSHIFT_SETUP_STATE_SO_TYPE,
        NIGHTSHIFT_SETUP_STATE_SO_ID
      );
      const current = withStaleRunFailed(toNightshiftSetupState(so.attributes), now());
      if (current.status === 'running') return { claimed: false, state: current };
      version = so.version;
    } catch (error) {
      if (!(error instanceof Error && SavedObjectsErrorHelpers.isNotFoundError(error))) throw error;
    }
    try {
      if (version) {
        await client.update<NightshiftSetupStateAttributes>(
          NIGHTSHIFT_SETUP_STATE_SO_TYPE,
          NIGHTSHIFT_SETUP_STATE_SO_ID,
          stamped,
          { version }
        );
      } else {
        await client.create<NightshiftSetupStateAttributes>(
          NIGHTSHIFT_SETUP_STATE_SO_TYPE,
          stamped,
          { id: NIGHTSHIFT_SETUP_STATE_SO_ID }
        );
      }
      return { claimed: true, state: stamped };
    } catch (error) {
      if (error instanceof Error && SavedObjectsErrorHelpers.isConflictError(error)) {
        // Another request claimed the space first: follow its run.
        return { claimed: false, state: await this.get() };
      }
      throw error;
    }
  },
  async put(state) {
    const stamped = { ...state, updatedAt: new Date(now()).toISOString() };
    await getSoClient().create<NightshiftSetupStateAttributes>(
      NIGHTSHIFT_SETUP_STATE_SO_TYPE,
      stamped,
      { id: NIGHTSHIFT_SETUP_STATE_SO_ID, overwrite: true }
    );
    return stamped;
  },
});
