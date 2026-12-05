/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory capture probe. Not product code.
 *
 * Alert Triage's half of retraction: when a decision is revoked, the session memory written from it
 * no longer holds, so it is forgotten. The memory id and its owner are read from the decision, where
 * the approval's remember step recorded them, because the session memory client cannot look a
 * memory up.
 *
 * The revoke runs as whoever starts it, and the memory belongs to Alert Triage's service account. So
 * the owner is passed explicitly: the owner itself needs nothing more, and anyone else needs
 * `contextEngine:manage_memory`, which is in no built-in role.
 *
 * Forgetting does not retract what dreaming learned from the memory: Context Engine's maintenance
 * treats a session memory as always present.
 */

import {
  MemoryForbiddenError,
  type ContextEnginePluginStart,
} from '@kbn/context-engine-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { pocForgetTriageDecisionMemoryStepCommonDefinition } from '../../../common/step_types/poc_triage_decision_memory';
import { TRIAGE_DECISIONS_AI_INDEX_DEST } from '../../../common/step_types/triage_decisions_index';
import type { DecisionMemoryLink } from './remember_triage_decisions_step';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const getPocForgetTriageDecisionMemoryStepDefinition = ({
  getContextEngine,
}: {
  getContextEngine: () => ContextEnginePluginStart | undefined;
}) =>
  createServerStepDefinition({
    ...pocForgetTriageDecisionMemoryStepCommonDefinition,
    handler: async ({ input, contextManager, logger }) => {
      const contextEngine = getContextEngine();
      const request = contextManager.getFakeRequest();
      if (!contextEngine || !request) {
        throw new ExecutionError({
          type: 'ApiError',
          message: 'Context Engine or the workflow request is not available',
        });
      }
      const { spaceId } = contextManager.getContext().workflow;

      let link: (DecisionMemoryLink & { space_id?: string }) | undefined;
      try {
        const { _source: source } = await contextManager
          .getScopedEsClient()
          .get<{ attributes?: DecisionMemoryLink & { space_id?: string } }>({
            index: TRIAGE_DECISIONS_AI_INDEX_DEST.value,
            id: input.decision_id,
            _source: ['attributes.memory_id', 'attributes.memory_user_id', 'attributes.space_id'],
          });
        link = source?.attributes;
      } catch (error) {
        const status = (error as { meta?: { statusCode?: number } })?.meta?.statusCode;
        if (status === 404) return { output: { outcome: 'not_found' as const } };
        if (status === 403)
          return { output: { outcome: 'denied' as const, message: messageOf(error) } };
        return { output: { outcome: 'failed' as const, message: messageOf(error) } };
      }
      if (link?.space_id !== spaceId) return { output: { outcome: 'not_found' as const } };
      const memoryId = link.memory_id;
      if (!memoryId) return { output: { outcome: 'no_memory' as const } };

      try {
        const [result] = await contextEngine.getSessionMemoryClient(request).forget({
          ...(link.memory_user_id ? { userId: link.memory_user_id } : {}),
          ids: [memoryId],
        });
        switch (result.outcome) {
          case 'forgotten':
          case 'already_forgotten':
          case 'not_found':
            return { output: { outcome: result.outcome, memory_id: memoryId } };
          default:
            return {
              output: { outcome: 'failed' as const, memory_id: memoryId, message: result.error },
            };
        }
      } catch (error) {
        logger.warn(
          `Could not forget memory ${memoryId} of decision ${input.decision_id}: ${messageOf(error)}`
        );
        return {
          output: {
            outcome:
              error instanceof MemoryForbiddenError ? ('denied' as const) : ('failed' as const),
            memory_id: memoryId,
            message: messageOf(error),
          },
        };
      }
    },
  });
