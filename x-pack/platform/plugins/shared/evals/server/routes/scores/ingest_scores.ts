/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  API_VERSIONS,
  EVALS_SCORES_URL,
  INTERNAL_API_ACCESS,
  IngestScoresRequestBody,
  IngestScoresRequestQuery,
} from '@kbn/evals-common';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';
import { EVALS_API_PRIVILEGES } from '../../../common';
import { findUnauthorizedTargetSpaces } from '../shared/authorize_target_spaces';
import type { RouteDependencies } from '../register_routes';
import type { WriteResult } from '../../storage/scores/write_result';

const SCORE_INGEST_PAYLOAD_CAP_BYTES = 5 * 1024 * 1024;

/** Uses explicit score space IDs when provided; otherwise defaults to the active space. */
export const resolveIngestSpaceIds = (
  explicit: string[] | undefined,
  activeSpaceId: string
): string[] => {
  if (!explicit || explicit.length === 0) {
    return [activeSpaceId];
  }
  return Array.from(new Set(explicit));
};

const getResponseStatusCode = ({
  ingested,
  conflicted,
  failed,
}: {
  ingested: number;
  conflicted: number;
  failed: Array<{ status: number }>;
}): 200 | 207 | 400 | 429 | 500 => {
  if (failed.length === 0) {
    return 200;
  }

  const landed = ingested + conflicted;
  if (landed > 0) {
    return 207;
  }

  if (failed.every(({ status }) => status === 400)) {
    return 400;
  }

  if (failed.some(({ status }) => status === 429)) {
    return 429;
  }

  return 500;
};

/** Adds up the results of the score, turn-score and transcript writes for the status code. */
const combineWriteResults = (results: WriteResult[]): WriteResult => ({
  ingested: results.reduce((total, { ingested }) => total + ingested, 0),
  conflicted: results.reduce((total, { conflicted }) => total + conflicted, 0),
  failed: results.flatMap(({ failed }) => failed),
});

const PART_LABELS = ['scores', 'turn scores', 'transcripts'] as const;

/** Every document of a write that threw, as failures. */
const toFailedWrite = (documentCount: number, reason: string): WriteResult => ({
  ingested: 0,
  conflicted: 0,
  failed: Array.from({ length: documentCount }, (_, index) => ({ index, status: 500, reason })),
});

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
};

export const registerIngestScoresRoute = ({
  router,
  logger,
  getSpaceId,
  checkManageEvalsPrivileges,
}: RouteDependencies) => {
  router.versioned
    .post({
      path: EVALS_SCORES_URL,
      access: INTERNAL_API_ACCESS,
      options: {
        body: {
          maxBytes: SCORE_INGEST_PAYLOAD_CAP_BYTES,
        },
      },
      security: {
        authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.manage] },
      },
      summary: 'Ingest evaluation scores',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            body: buildRouteValidationWithZod(IngestScoresRequestBody),
            query: buildRouteValidationWithZod(IngestScoresRequestQuery),
          },
        },
      },
      async (context, request, response) => {
        try {
          const explicitSpaceIds = request.body.space_ids;
          if (explicitSpaceIds?.includes(ALL_SPACES_ID)) {
            return response.badRequest({
              body: {
                message: `All spaces ("${ALL_SPACES_ID}") is not a space id; name each space the scores belong to.`,
              },
            });
          }

          const activeSpaceId = getSpaceId ? await getSpaceId(request) : DEFAULT_SPACE_ID;
          const spaceIds = resolveIngestSpaceIds(explicitSpaceIds, activeSpaceId);

          const unauthorizedSpaceIds = await findUnauthorizedTargetSpaces({
            request,
            requestedSpaceIds: explicitSpaceIds,
            activeSpaceId,
            checkManageEvalsPrivileges,
          });

          if (unauthorizedSpaceIds.length > 0) {
            return response.forbidden({
              body: {
                message: `Insufficient privileges to assign evaluation scores to space(s): ${unauthorizedSpaceIds.join(
                  ', '
                )}.`,
              },
            });
          }

          const { evaluationScoreService, turnScoreService, transcriptService } =
            await context.evals;
          const writeOptions = { waitForRefresh: request.query.refresh !== 'false' };
          // The three streams are written independently, so one failing doesn't hide what
          // the others stored; retries are safe since document ids are deterministic.
          const { body: requestBody } = request;
          const [result, turnScoresResult, transcriptsResult] = (
            await Promise.allSettled([
              evaluationScoreService.write(requestBody, spaceIds, writeOptions),
              turnScoreService.write(requestBody, spaceIds, writeOptions),
              transcriptService.write(requestBody, spaceIds, writeOptions),
            ])
          ).map((outcome, part) => {
            if (outcome.status === 'fulfilled') return outcome.value;
            const reason = getErrorMessage(outcome.reason);
            logger.error(
              `Failed to ingest ${PART_LABELS[part]} for experiment "${requestBody.experiment_id}": ${reason}`
            );
            return toFailedWrite(
              [requestBody.scores, requestBody.turn_scores, requestBody.transcripts][part]
                ?.length ?? 0,
              reason
            );
          });

          const body = {
            ...result,
            ...(request.body.turn_scores?.length ? { turn_scores: turnScoresResult } : {}),
            ...(request.body.transcripts?.length ? { transcripts: transcriptsResult } : {}),
          };
          const statusCode = getResponseStatusCode(
            combineWriteResults([result, turnScoresResult, transcriptsResult])
          );

          if (statusCode === 200) {
            return response.ok({ body });
          }

          return response.custom({ statusCode, body });
        } catch (error) {
          logger.error(
            `Failed to ingest evaluation scores for experiment "${request.body.experiment_id}": ${error}`
          );
          return response.customError({
            statusCode: 500,
            body: {
              message: getErrorMessage(error),
            },
          });
        }
      }
    );
};
