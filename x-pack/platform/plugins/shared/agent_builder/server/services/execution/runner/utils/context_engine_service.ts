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
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
  type ContextEnginePluginStart,
} from '@kbn/context-engine-plugin/server';
import {
  MAX_RECALL_TOKEN_BUDGET,
  RECALL_AI_INDEX_PREFIX,
} from '@kbn/context-engine-plugin/common/constants';

export const UNEXPECTED_ERROR_MESSAGE =
  'An unexpected error occurred. Details are in the Kibana logs.';

/** Errors the Context Engine clients raise on purpose, with a message written for the caller. */
const KNOWN_ERRORS = [
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
] as const;

const isKnownError = (error: unknown): boolean =>
  KNOWN_ERRORS.some((KnownError) => error instanceof KnownError);

export const createContextEngineService = ({
  contextEngine,
  request,
  logger,
}: {
  contextEngine: ContextEnginePluginStart | undefined;
  request: KibanaRequest;
  logger: Logger;
}): ContextEngineService => {
  return {
    isAvailable: () => contextEngine !== undefined,
    recall: async ({ query, aiIndexIds }) => {
      if (!contextEngine) {
        throw new Error('Recall requires the Context Engine plugin.');
      }
      try {
        const { results } = await contextEngine.getRecallClient(request).recall({
          query,
          include: aiIndexIds.map((id) => `${RECALL_AI_INDEX_PREFIX}${id}` as const),
          tokenBudget: MAX_RECALL_TOKEN_BUDGET,
        });
        return results;
      } catch (error) {
        if (isKnownError(error)) {
          throw error;
        }
        // Anything else can carry Elasticsearch or store details, so those stay in the logs.
        const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
        logger.error(`Context Engine recall failed: ${detail}`);
        throw new Error(UNEXPECTED_ERROR_MESSAGE);
      }
    },
  };
};
