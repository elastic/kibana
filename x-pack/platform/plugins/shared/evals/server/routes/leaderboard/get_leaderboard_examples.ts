/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EVALS_LEADERBOARD_EXAMPLES_URL,
  API_VERSIONS,
  INTERNAL_API_ACCESS,
  GetLeaderboardExamplesRequestQuery,
  buildLeaderboardExampleLinksAggregation,
  buildLeaderboardExamples,
  buildLeaderboardFilterQuery,
  parseLeaderboardExampleLinks,
  MAX_LEADERBOARD_PIPELINES,
  type GetLeaderboardExamplesResponse,
} from '@kbn/evals-common';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { EVALS_API_PRIVILEGES } from '../../../common';
import type { RouteDependencies } from '../register_routes';
import { COMPLETE_RESULTS_ONLY, fetchObservations } from './get_leaderboard';

const MAX_EXAMPLE_DATASETS = 100;

export const registerGetLeaderboardExamplesRoute = ({
  router,
  logger,
  getSpaceId,
}: RouteDependencies) => {
  router.versioned
    .get({
      path: EVALS_LEADERBOARD_EXAMPLES_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.read] },
      },
      summary: "Get the examples behind a model's leaderboard scores",
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            query: buildRouteValidationWithZod(GetLeaderboardExamplesRequestQuery),
          },
        },
      },
      async (context, request, response) => {
        try {
          const {
            suite_id: suiteId,
            model_id: modelId,
            from,
            to,
            branch,
            pipelines = [],
            dataset_ids: datasetIds = [],
            include_local_runs: includeLocalRuns,
            judge_model_id: judgeModelId,
            latest_runs_per_example: latestRunsPerExample,
          } = request.query;

          if (pipelines.length > MAX_LEADERBOARD_PIPELINES) {
            return response.badRequest({
              body: { message: `At most ${MAX_LEADERBOARD_PIPELINES} pipelines can be selected.` },
            });
          }
          if (datasetIds.length > MAX_EXAMPLE_DATASETS) {
            return response.badRequest({
              body: { message: `At most ${MAX_EXAMPLE_DATASETS} datasets can be selected.` },
            });
          }

          const { evaluationScoreService } = await context.evals;
          const spaceId = getSpaceId ? await getSpaceId(request) : DEFAULT_SPACE_ID;
          const query = {
            bool: {
              filter: [
                buildLeaderboardFilterQuery({
                  suiteIds: [suiteId],
                  datasetIds,
                  from,
                  to,
                  branch,
                  pipelines,
                  includeLocalRuns,
                  judgeModelId,
                  spaceId,
                }),
                { term: { 'task.model.id': modelId } },
              ],
            },
          };

          const [{ observations, truncated }, linksResponse] = await Promise.all([
            fetchObservations(evaluationScoreService, query),
            evaluationScoreService.search({
              ...COMPLETE_RESULTS_ONLY,
              query,
              size: 0,
              aggs: buildLeaderboardExampleLinksAggregation(),
            }),
          ]);

          const body: GetLeaderboardExamplesResponse = {
            examples: buildLeaderboardExamples(observations, {
              ...parseLeaderboardExampleLinks(linksResponse.aggregations),
              latestRunsPerExample,
            }),
            truncated,
          };
          return response.ok({ body });
        } catch (error) {
          logger.error(
            `Failed to list the leaderboard examples: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          return response.customError({
            statusCode: 500,
            body: { message: 'Failed to list the leaderboard examples' },
          });
        }
      }
    );
};
