/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { Logger } from '@kbn/logging';
import type { ContextEngineService } from '@kbn/agent-builder-server/runner';
import {
  AiIndexNotFoundError,
  AiIndexWriteForbiddenError,
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
  RememberCapacityError,
  SessionMemoryNotFoundError,
  type ContextEnginePluginStart,
} from '@kbn/context-engine-plugin/server';
import {
  MAX_RECALL_TOKEN_BUDGET,
  RECALL_AI_INDEX_PREFIX,
  type ForgetSessionMemoryResult,
} from '@kbn/context-engine-common';

export const UNEXPECTED_ERROR_MESSAGE =
  'An unexpected error occurred. Details are in the Kibana logs.';

/** Errors the Context Engine clients raise on purpose, with a message written for the caller. */
const KNOWN_ERRORS = [
  AiIndexNotFoundError,
  AiIndexWriteForbiddenError,
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
  RememberCapacityError,
  SessionMemoryNotFoundError,
] as const;

const isKnownError = (error: unknown): boolean =>
  KNOWN_ERRORS.some((KnownError) => error instanceof KnownError);

type ContextEngineOperation = Exclude<keyof ContextEngineService, 'isAvailable'>;

interface ContextEngineCall<TResult> {
  operation: ContextEngineOperation;
  call: (plugin: ContextEnginePluginStart) => Promise<TResult>;
}

export const createContextEngineService = ({
  contextEngine,
  request,
  logger,
}: {
  contextEngine: ContextEnginePluginStart | undefined;
  request: KibanaRequest;
  logger: Logger;
}): ContextEngineService => {
  const callContextEngine = async <TResult>({
    operation,
    call,
  }: ContextEngineCall<TResult>): Promise<TResult> => {
    if (!contextEngine) {
      throw new Error(`The Context Engine plugin is required to ${operation}.`);
    }
    try {
      return await call(contextEngine);
    } catch (error) {
      if (isKnownError(error)) {
        throw error;
      }
      // Anything else can carry Elasticsearch or store details, so those stay in the logs.
      const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
      logger.error(`Context Engine ${operation} failed: ${detail}`);
      throw new Error(UNEXPECTED_ERROR_MESSAGE);
    }
  };

  /** A failed forget carries the store's own error, so its details stay in the logs too. */
  const hideFailureDetail = (result: ForgetSessionMemoryResult): ForgetSessionMemoryResult => {
    if (result.outcome !== 'failed') {
      return result;
    }
    logger.error(`Context Engine forget failed for memory [${result.id}]: ${result.error}`);
    return { ...result, error: UNEXPECTED_ERROR_MESSAGE };
  };

  return {
    isAvailable: () => contextEngine !== undefined,
    recall: ({ query, aiIndexIds }) =>
      callContextEngine({
        operation: 'recall',
        call: async (plugin) => {
          const { results } = await plugin.getRecallClient(request).recall({
            query,
            include: [
              ...aiIndexIds.map((id) => `${RECALL_AI_INDEX_PREFIX}${id}` as const),
              'session_memory',
            ],
            tokenBudget: MAX_RECALL_TOKEN_BUDGET,
          });
          return results;
        },
      }),
    remember: ({ sessionId, content, aiIndexIds, id }) =>
      callContextEngine({
        operation: 'remember',
        call: (plugin) =>
          plugin.getSessionMemoryClient(request).remember({ id, sessionId, content, aiIndexIds }),
      }),
    forget: ({ ids }) =>
      callContextEngine({
        operation: 'forget',
        call: async (plugin) => {
          const results = await plugin.getSessionMemoryClient(request).forget({ ids });
          return results.map(hideFailureDetail);
        },
      }),
  };
};
