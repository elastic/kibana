/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  API_VERSIONS,
  EVALS_EXPERIMENT_EXAMPLE_TRANSCRIPT_URL,
  INTERNAL_API_ACCESS,
  GetEvaluationExperimentExampleTranscriptRequestParams,
  GetEvaluationExperimentExampleTranscriptRequestQuery,
  buildDatasetExampleScoresQuery,
  type EvaluationTurnScore,
  type GetEvaluationExperimentExampleTranscriptResponse,
  type Transcript,
} from '@kbn/evals-common';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { z } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { EVALS_API_PRIVILEGES } from '../../../common';
import type { RouteDependencies } from '../register_routes';
import { handleMaximumResponseSizeExceededError } from '../utils/handle_response_size_error';

/** Upper bound on the turn scores returned for one example repetition: one page of search hits. */
const MAX_TURN_SCORES = 10_000;

interface TranscriptSource {
  experiment_id?: string;
  transcript?: Transcript;
}

interface TurnScoreSource {
  conversation?: { key?: string };
  turn?: { id?: string; index?: number };
  evaluator?: EvaluationTurnScore['evaluator'];
}

const buildExampleRepetitionQuery = ({
  datasetId,
  filterId,
  filterField,
  spaceId,
  exampleId,
  repetitionIndex,
}: {
  datasetId: string;
  filterId: string;
  filterField: 'experiment_id' | 'metadata.execution_id';
  spaceId: string;
  exampleId: string;
  repetitionIndex: number;
}) => {
  const query = buildDatasetExampleScoresQuery(datasetId, filterId, { filterField, spaceId });
  query.bool.must.push(
    { term: { 'example.id': exampleId } },
    { term: { 'task.repetition_index': repetitionIndex } }
  );
  return query;
};

const toTurnScore = (source: TurnScoreSource): EvaluationTurnScore | undefined => {
  const { conversation, turn, evaluator } = source;
  if (!conversation?.key || !turn?.id || turn.index === undefined || !evaluator?.name) {
    return undefined;
  }
  return {
    conversation_key: conversation.key,
    turn_id: turn.id,
    turn_index: turn.index,
    evaluator,
  };
};

export const registerGetExperimentExampleTranscriptRoute = ({
  router,
  logger,
  getSpaceId,
}: RouteDependencies) => {
  router.versioned
    .get({
      path: EVALS_EXPERIMENT_EXAMPLE_TRANSCRIPT_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.read] },
      },
      summary: 'Get evaluation experiment example transcript',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            params: buildRouteValidationWithZod(
              GetEvaluationExperimentExampleTranscriptRequestParams.extend({
                repetitionIndex: z.coerce.number().int().min(0),
              })
            ),
            query: buildRouteValidationWithZod(
              GetEvaluationExperimentExampleTranscriptRequestQuery
            ),
          },
        },
      },
      async (context, request, response) => {
        try {
          const { experimentId, datasetId, exampleId, repetitionIndex } = request.params;
          const { execution_id: executionId } = request.query;
          const { transcriptService, turnScoreService } = await context.evals;
          const spaceId = getSpaceId ? await getSpaceId(request) : DEFAULT_SPACE_ID;
          const query = buildExampleRepetitionQuery({
            datasetId,
            filterId: executionId ?? experimentId,
            filterField: executionId ? 'metadata.execution_id' : 'experiment_id',
            spaceId,
            exampleId,
            repetitionIndex,
          });

          const transcriptResponse = await transcriptService.search({
            query,
            size: 1,
            sort: [{ '@timestamp': { order: 'desc' } }],
            _source_includes: ['experiment_id', 'transcript'],
            track_total_hits: false,
          });
          const { transcript, experiment_id: transcriptExperimentId } = (transcriptResponse.hits
            ?.hits[0]?._source ?? {}) as TranscriptSource;

          // An execution can hold several experiments on the same example, so only the turn
          // scores of the transcript's own experiment belong with it. The path's experiment id
          // can't tell them apart: the UI links to an execution with the execution id there.
          const turnScoresResponse = await turnScoreService.search({
            query: transcriptExperimentId
              ? {
                  bool: {
                    must: [...query.bool.must, { term: { experiment_id: transcriptExperimentId } }],
                  },
                }
              : query,
            size: MAX_TURN_SCORES,
            sort: [{ 'turn.index': { order: 'asc' } }, { 'evaluator.name': { order: 'asc' } }],
            _source_includes: ['conversation', 'turn', 'evaluator'],
            track_total_hits: MAX_TURN_SCORES + 1,
          });

          const turnScores = (turnScoresResponse.hits?.hits ?? []).flatMap((hit) => {
            const turnScore = toTurnScore((hit._source ?? {}) as TurnScoreSource);
            return turnScore ? [turnScore] : [];
          });

          const { total } = turnScoresResponse.hits ?? {};
          const totalTurnScores = typeof total === 'number' ? total : (total?.value ?? 0);

          const body: GetEvaluationExperimentExampleTranscriptResponse = {
            ...(transcript ? { transcript } : {}),
            turn_scores: turnScores,
            turn_scores_truncated: totalTurnScores > MAX_TURN_SCORES,
          };

          return response.ok({ body });
        } catch (error) {
          const tooLarge = handleMaximumResponseSizeExceededError({
            error,
            response,
            logger,
            context: 'Get experiment example transcript',
          });
          if (tooLarge) return tooLarge;

          logger.error(`Failed to get experiment example transcript: ${error}`);
          return response.customError({
            statusCode: 500,
            body: { message: 'Failed to get experiment example transcript' },
          });
        }
      }
    );
};
