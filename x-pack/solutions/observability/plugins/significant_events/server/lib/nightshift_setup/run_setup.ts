/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import {
  NightshiftModelBlockedError,
  NightshiftModelNotFoundError,
  NightshiftNoModelAvailableError,
} from '@kbn/significant-events-schema';
import type { NightshiftSetupError, NightshiftSetupState } from '../../../common/nightshift_setup';
import { createInitialNightshiftSetupState } from '../../../common/nightshift_setup';
import {
  InvalidAgentAnswerError,
  dropDuplicateProposals,
  parseProposedSources,
  type ProposedSource,
} from './discover_sources';
import type { NightshiftSetupStateStore } from './state_store';

export interface NightshiftSetupDeps {
  store: NightshiftSetupStateStore;
  /** Every source of the space, enabled or not. */
  listSources: () => Promise<NightshiftSource[]>;
  createSource: (proposal: ProposedSource) => Promise<NightshiftSource>;
  /** Fails with a Nightshift model error when no model can run the discovery. */
  resolveConnectorId: () => Promise<string>;
  /** Runs the agent and returns its answer text. */
  discover: (params: {
    connectorId: string;
    existingSources: NightshiftSource[];
  }) => Promise<string>;
  /** Starts knowledge indicator generation; false when it did not start (paused or unavailable). */
  scheduleOnboarding: (source: NightshiftSource) => Promise<boolean>;
  isAgentBuilderAvailable: boolean;
  logger: Logger;
}

const NO_AGENT_BUILDER_MESSAGE =
  'Agent Builder is not available in this deployment, so sources cannot be discovered automatically. Add sources on the Sources page.';

const NOT_SCHEDULED_MESSAGE =
  'Knowledge indicator generation did not start, because significant events activity is paused or unavailable. Resume activity in the settings, then generate knowledge indicators from the Sources page.';

class AgentBuilderUnavailableError extends Error {
  constructor() {
    super(NO_AGENT_BUILDER_MESSAGE);
    this.name = 'AgentBuilderUnavailableError';
  }
}

const toError = (error: unknown): NightshiftSetupError => {
  if (error instanceof AgentBuilderUnavailableError) {
    return { code: 'agent_builder_unavailable', message: error.message };
  }
  if (
    error instanceof NightshiftNoModelAvailableError ||
    error instanceof NightshiftModelNotFoundError ||
    error instanceof NightshiftModelBlockedError
  ) {
    return { code: 'no_model', message: error.message };
  }
  if (error instanceof InvalidAgentAnswerError) {
    return { code: 'invalid_agent_answer', message: error.message };
  }
  return { code: 'failed', message: error instanceof Error ? error.message : String(error) };
};

/**
 * Claims the setup of a space. A setup that is already running is left alone, so a second click
 * (or a second tab) follows the first run instead of starting another. Otherwise the state moves to
 * running and `completion` resolves when the run ends; the caller keeps the response short and lets
 * it go on in the background.
 */
export const startNightshiftSetup = async (
  deps: NightshiftSetupDeps
): Promise<{ state: NightshiftSetupState; completion?: Promise<void> }> => {
  const initial = createInitialNightshiftSetupState();
  const { claimed, state } = await deps.store.claim({
    ...initial,
    status: 'running',
    startedAt: new Date().toISOString(),
    discovery: { ...initial.discovery, status: 'running' },
  });
  if (!claimed) {
    return { state };
  }
  return { state, completion: runNightshiftSetup(deps, state) };
};

const runNightshiftSetup = async (
  deps: NightshiftSetupDeps,
  initial: NightshiftSetupState
): Promise<void> => {
  const { store, logger } = deps;
  let state = initial;
  const save = async (next: NightshiftSetupState) => {
    state = await store.put(next);
  };

  try {
    // Discovery: an agent proposes sources, the setup checks and creates them.
    let created: NightshiftSource[] = [];
    try {
      if (!deps.isAgentBuilderAvailable) {
        throw new AgentBuilderUnavailableError();
      }
      const existingSources = await deps.listSources();
      const connectorId = await deps.resolveConnectorId();
      const { proposals, invalid } = parseProposedSources(
        await deps.discover({ connectorId, existingSources })
      );
      const { fresh, duplicateCount } = dropDuplicateProposals(proposals, existingSources);
      const rejected = [...invalid];
      // One at a time: each create validates the query against Elasticsearch and allocates a slug.
      for (const proposal of fresh) {
        try {
          created.push(await deps.createSource(proposal));
        } catch (error) {
          rejected.push({
            title: proposal.title,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
      await save({
        ...state,
        discovery: {
          status: 'completed',
          proposedCount: proposals.length,
          duplicateCount,
          createdSourceIds: created.map(({ id }) => id),
          rejected,
        },
      });
    } catch (error) {
      created = [];
      const setupError = toError(error);
      logger.warn(`Nightshift setup: source discovery failed: ${setupError.message}`);
      await save({
        ...state,
        status: 'failed',
        discovery: { ...state.discovery, status: 'failed', error: setupError },
        generation: { ...state.generation, status: 'skipped' },
      });
      return;
    }

    // Generation: start the knowledge indicator run of every source the setup just added.
    if (created.length === 0) {
      await save({
        ...state,
        status: 'completed',
        generation: { ...state.generation, status: 'skipped' },
      });
      return;
    }
    await save({ ...state, generation: { ...state.generation, status: 'running' } });
    const scheduledSourceIds: string[] = [];
    const failedSourceIds: string[] = [];
    let firstError: NightshiftSetupError | undefined;
    for (const source of created) {
      try {
        if (await deps.scheduleOnboarding(source)) {
          scheduledSourceIds.push(source.id);
        } else {
          failedSourceIds.push(source.id);
          firstError ??= { code: 'paused', message: NOT_SCHEDULED_MESSAGE };
        }
      } catch (error) {
        failedSourceIds.push(source.id);
        firstError ??= toError(error);
        logger.warn(
          `Nightshift setup: could not start generation for "${source.slug}": ${String(error)}`
        );
      }
    }
    await save({
      ...state,
      status: firstError ? 'failed' : 'completed',
      generation: {
        status: firstError ? 'failed' : 'completed',
        ...(firstError ? { error: firstError } : {}),
        scheduledSourceIds,
        failedSourceIds,
      },
    });
  } catch (error) {
    // Reading or writing the state itself failed: nothing left to report to but the log.
    logger.error(`Nightshift setup stopped: ${String(error)}`);
    await store
      .put({
        ...state,
        status: 'failed',
        discovery:
          state.discovery.status === 'running'
            ? { ...state.discovery, status: 'failed', error: toError(error) }
            : state.discovery,
        generation:
          state.generation.status === 'running'
            ? { ...state.generation, status: 'failed', error: toError(error) }
            : state.generation,
      })
      .catch(() => undefined);
  }
};
