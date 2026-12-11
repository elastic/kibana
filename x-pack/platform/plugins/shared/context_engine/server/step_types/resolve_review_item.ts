/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { resolveReviewItemStepCommonDefinition } from '../../common/step_types/resolve_review_item';
import {
  applyReviewDecision,
  type ReviewDecisionResult,
} from '../maintenance/apply_review_decision';
import { createMaintenanceReader } from '../maintenance/reader';
import { resolveDreamingAiIndex } from './gather_maintenance';
import type { DreamingKiStepDependencies, DreamingStepDependencies } from './helpers';
import {
  assertDreamingAvailable,
  assertKiWritePrivilege,
  assertWritableDest,
  kiWriterFromContext,
} from './helpers';

const ERROR_TYPES: Readonly<Record<Exclude<ReviewDecisionResult['status'], 'resolved'>, string>> = {
  stale: 'ConflictError',
  invalid: 'ValidationError',
  failed: 'ApiError',
};

export const getResolveReviewItemStepDefinition = ({
  getAiIndexService,
  isDreamingAvailable,
  checkWritePrivilege,
  getSessionMemoryService,
}: DreamingKiStepDependencies & Pick<DreamingStepDependencies, 'getSessionMemoryService'>) =>
  createServerStepDefinition({
    ...resolveReviewItemStepCommonDefinition,
    handler: async (context) => {
      const request = context.contextManager.getFakeRequest();
      const stepContext = context.contextManager.getContext();
      const { spaceId } = stepContext.workflow;
      await assertDreamingAvailable(isDreamingAvailable, spaceId);
      await assertKiWritePrivilege(checkWritePrivilege, request, spaceId);

      const {
        ai_index_id: aiIndexId,
        review_item: {
          kind,
          trigger,
          confidence,
          reason,
          winner_id: winnerId,
          loser_ids: loserIds,
          keep_id: keepId,
          title,
          description,
          content,
          fingerprint,
        },
      } = context.input;
      const { dest } = await resolveDreamingAiIndex(getAiIndexService, aiIndexId, spaceId);
      assertWritableDest(aiIndexId, dest);
      const esClient = context.contextManager.getScopedEsClient();

      const result = await applyReviewDecision(
        {
          esClient,
          reader: createMaintenanceReader({
            esClient,
            dest,
            spaceId,
            aiIndexId,
            sessionMemoryService: await getSessionMemoryService(),
            abortSignal: context.abortSignal,
          }),
          aiIndexId,
          dest,
          spaceId,
          writer: kiWriterFromContext(stepContext),
          abortSignal: context.abortSignal,
        },
        {
          kind,
          trigger,
          ...(confidence !== undefined && { confidence }),
          reason,
          winnerId,
          loserIds,
          text: {
            ...(title !== undefined && { title }),
            ...(description !== undefined && { description }),
            ...(content !== undefined && { content: content.join('') }),
          },
          fingerprint,
        },
        keepId
      );
      if (result.status !== 'resolved') {
        throw new ExecutionError({
          type: ERROR_TYPES[result.status],
          message: `The review item was not resolved: ${result.reason}`,
        });
      }
      return { output: { kept_id: result.keptId, tombstoned_ids: result.tombstonedIds } };
    },
  });
