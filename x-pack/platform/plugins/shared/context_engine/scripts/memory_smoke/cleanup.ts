/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FlowResponse, MemorySmokeFlow } from './flow';

export const SESSION_MEMORY_DATA_STREAM = '.context-engine-session-memory';

export interface SavedSetting {
  path: string;
  id: string;
  previous: boolean | undefined;
}

export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A 4xx other than a timeout means the server refused the request, so nothing was created. */
export const isDefinitiveRejection = (status: number | undefined): boolean =>
  status !== undefined && status >= 400 && status < 500 && status !== 408;

/** Only this message proves the AI index is gone. A bare 404 is also what the routes answer while Context Engine is off in the space, with the AI index still there. */
export const isAiIndexNotFound = (aiIndexId: string, response: FlowResponse): boolean =>
  response.status === 404 &&
  (response.body as { message?: string } | null)?.message === `AI index '${aiIndexId}' not found`;

/** Kibana keeps a backing store that other AI indices still use, and says so in the 200 body. */
export const keptSharedBackingStore = (errors: string[] | undefined): boolean =>
  (errors ?? []).some((message) => message.startsWith('Did not delete the backing store'));

/** The parts of a delete-by-query response that tell whether it deleted everything. */
export interface DeleteByQueryOutcome {
  timed_out?: boolean;
  version_conflicts?: number;
  failures?: unknown[];
}

/** The parts of an invalidate API key response that tell whether it revoked the key. */
export interface InvalidateApiKeyOutcome {
  error_count?: number;
  error_details?: unknown[];
}

/** A description of what a delete-by-query left behind, or undefined when it finished cleanly. */
export const describeIncompleteDelete = (outcome: DeleteByQueryOutcome): string | undefined => {
  const problems = [
    outcome.timed_out ? 'timed out' : undefined,
    outcome.version_conflicts ? `${outcome.version_conflicts} version conflicts` : undefined,
    outcome.failures?.length ? `failures: ${JSON.stringify(outcome.failures)}` : undefined,
  ].filter(Boolean);
  return problems.length > 0 ? problems.join(', ') : undefined;
};

export interface CleanupEsClient {
  indices: {
    delete: (params: { index: string }, options: { ignore: number[] }) => Promise<unknown>;
    refresh: (
      params: { index: string },
      options: { ignore: number[]; headers: Record<string, string> }
    ) => Promise<unknown>;
  };
  deleteByQuery: (
    params: { index: string; query: object; refresh: boolean },
    options: { ignore: number[]; headers: Record<string, string> }
  ) => Promise<DeleteByQueryOutcome>;
  security: {
    invalidateApiKey: (
      params: { ids: string[] } | { name: string; owner: boolean }
    ) => Promise<InvalidateApiKeyOutcome>;
  };
}

/** What the scenario has attempted to create, set before each request is sent. */
export interface CleanupState {
  aiIndexAttempted: boolean;
  backingIndexAttempted: boolean;
  apiKeyAttempted: boolean;
  apiKeyId: string | undefined;
  rememberId: string | undefined;
  savedSettings: SavedSetting[];
}

export const createCleanupState = (): CleanupState => ({
  aiIndexAttempted: false,
  backingIndexAttempted: false,
  apiKeyAttempted: false,
  apiKeyId: undefined,
  rememberId: undefined,
  savedSettings: [],
});

/** Clears an attempt flag when the server definitively refused the create, so cleanup never removes what the run did not create. */
export const settleAttempt = (
  state: CleanupState,
  key: 'aiIndexAttempted' | 'backingIndexAttempted' | 'apiKeyAttempted',
  status: number | undefined
): void => {
  state[key] = !isDefinitiveRejection(status);
};

export interface CleanupDeps {
  state: CleanupState;
  scenario: { aiIndexId: string; backingIndex: string; sessionId: string };
  apiKeyName: string;
  log: { warning: (message: string) => void };
  flow: Pick<MemorySmokeFlow, 'forget' | 'deleteAiIndex' | 'getAiIndex'>;
  esClient: CleanupEsClient;
  restoreSetting: (setting: SavedSetting) => Promise<void>;
}

/**
 * Cleanup in passes. One pass removes what exists now and is safe to repeat, so a resource that
 * finishes being created after an earlier pass is removed by the next one. Only what the scenario
 * created is touched. Warnings are logged, never thrown, so they cannot change the verdict.
 */
export const createCleanup = ({
  state,
  scenario,
  apiKeyName,
  log,
  flow,
  esClient,
  restoreSetting,
}: CleanupDeps) => {
  let aiIndexGone = false;
  let backingIndexShared = false;
  let forgottenId: string | undefined;
  let sessionMemoryCleanedFor: string | undefined | null = null;
  // Once the scenario has settled and its last pass is done, nothing can be created late any more.
  let closed = false;
  let queue: Promise<void> = Promise.resolve();

  const step = async (name: string, action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      log.warning(`Cleanup step "${name}" failed: ${describeError(error)}`);
    }
  };

  const runPass = async () => {
    if (closed) {
      return;
    }

    if (state.rememberId && forgottenId !== state.rememberId) {
      const id = state.rememberId;
      forgottenId = id;
      await step('forget the memory', () => flow.forget([{ source: 'session_memory', id }]));
    }
    let aiIndexAbsent = aiIndexGone;
    if (state.aiIndexAttempted && !aiIndexGone) {
      await step('delete the AI index', async () => {
        const deleted = await flow.deleteAiIndex(scenario.aiIndexId, {
          deleteKnowledgeIndicators: true,
          deleteAutomations: true,
        });
        if (deleted.status === 200) {
          // A confirmed delete is final, so later passes skip this step. A not-found answer is
          // not: the registration may still be in flight and finish after this pass.
          aiIndexGone = true;
          aiIndexAbsent = true;
        }
        const errors = deleted.status === 200 ? (deleted.body as { errors?: string[] }).errors : [];
        if (keptSharedBackingStore(errors)) {
          backingIndexShared = true;
        }
        if (isAiIndexNotFound(scenario.aiIndexId, deleted)) {
          aiIndexAbsent = true;
          return;
        }
        if (deleted.status === 200 && !errors?.length) {
          return;
        }
        log.warning(
          `Deleting AI index ${scenario.aiIndexId} did not finish cleanly: HTTP ${
            deleted.status
          } ${JSON.stringify(deleted.body)}. Check for a leftover AI index, backing index or dreaming workflows.`
        );
        if (deleted.status !== 200) {
          // The route removes the entry before it looks at the backing index, so a failure
          // after that point leaves the entry gone. Ask, while Context Engine is still on.
          aiIndexAbsent = isAiIndexNotFound(
            scenario.aiIndexId,
            await flow.getAiIndex(scenario.aiIndexId)
          );
        }
      });
    }
    if (state.backingIndexAttempted && state.aiIndexAttempted && !aiIndexAbsent) {
      log.warning(
        `Keeping backing index ${scenario.backingIndex}: AI index ${scenario.aiIndexId} may still use it.`
      );
    } else if (state.backingIndexAttempted && backingIndexShared) {
      // Already warned about with the delete result: Kibana kept it on purpose.
    } else if (state.backingIndexAttempted) {
      await step('delete the backing index', () =>
        esClient.indices.delete({ index: scenario.backingIndex }, { ignore: [404] })
      );
    }
    if (sessionMemoryCleanedFor !== (state.rememberId ?? undefined)) {
      sessionMemoryCleanedFor = state.rememberId ?? undefined;
      // Only these requests need to present themselves as Kibana to reach the system data stream.
      const headers = { 'x-elastic-product-origin': 'kibana' };
      // The tombstone from `_forget` is not searchable until the stream is refreshed.
      await step('refresh the session memory stream', () =>
        esClient.indices.refresh({ index: SESSION_MEMORY_DATA_STREAM }, { ignore: [404], headers })
      );
      try {
        const outcome = await esClient.deleteByQuery(
          {
            index: SESSION_MEMORY_DATA_STREAM,
            query: { term: { session_id: scenario.sessionId } },
            refresh: true,
          },
          { ignore: [404], headers }
        );
        const incomplete = describeIncompleteDelete(outcome ?? {});
        if (incomplete) {
          log.warning(
            `Deleting the session memory documents did not finish (${incomplete}). ` +
              `Leftovers in ${SESSION_MEMORY_DATA_STREAM}: session ${scenario.sessionId}, memory ${
                state.rememberId ?? 'none'
              }.`
          );
        }
      } catch (error) {
        log.warning(
          `Could not delete the session memory documents (${describeError(error)}). ` +
            `Leftovers in ${SESSION_MEMORY_DATA_STREAM}: session ${scenario.sessionId}, memory ${
              state.rememberId ?? 'none'
            }.`
        );
      }
    }
    for (const setting of state.savedSettings.splice(0).reverse()) {
      await step(`restore ${setting.id}`, () => restoreSetting(setting));
    }
    if (state.apiKeyAttempted) {
      const keyId = state.apiKeyId;
      await step('invalidate the API key', async () => {
        const outcome = await esClient.security.invalidateApiKey(
          keyId ? { ids: [keyId] } : { name: apiKeyName, owner: true }
        );
        if (outcome?.error_count) {
          log.warning(
            `The temporary API key may still be usable until it expires (${
              outcome.error_count
            } errors: ${JSON.stringify(outcome.error_details ?? [])}).`
          );
        }
      });
    }
  };

  return {
    /** Queues one pass after the passes already queued. */
    cleanup: (): Promise<void> => {
      queue = queue.then(runPass);
      return queue;
    },
    /** Makes every later pass do nothing. */
    markClosed: (): void => {
      closed = true;
    },
  };
};
