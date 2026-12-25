/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EVALS_LEADERBOARD_URL,
  API_VERSIONS,
  INTERNAL_API_ACCESS,
  GetModelLeaderboardRequestQuery,
  buildLeaderboard,
  buildLeaderboardFilterQuery,
  buildLeaderboardObservationsAggregation,
  buildLeaderboardSlicesAggregation,
  buildFilterOptionsAggregation,
  parseLeaderboardObservations,
  parseLeaderboardSlices,
  parseFilterOptions,
  DEFAULT_LEADERBOARD_BOOTSTRAP_SAMPLES,
  MAX_LEADERBOARD_BUCKETS,
  MAX_LEADERBOARD_PIPELINES,
  MAX_LEADERBOARD_SUITES,
  type CompositeAfterKey,
  type GetModelLeaderboardResponse,
  type LeaderboardDataset,
  type LeaderboardObservation,
  type LeaderboardSliceMetadata,
} from '@kbn/evals-common';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { EVALS_API_PRIVILEGES } from '../../../common';
import type { EvaluationScoreService } from '../../storage/scores/evaluation_score_service';
import type { RouteDependencies } from '../register_routes';

type Query = ReturnType<typeof buildLeaderboardFilterQuery>;

/** A failed shard or a timeout must be an error: missing scores would silently change the ranking. */
export const COMPLETE_RESULTS_ONLY = { allow_partial_search_results: false } as const;

const MAX_LEADERBOARD_DATASETS = 100;

/** Every (suite, dataset) with scores, from the slice metadata. */
const listDatasets = (
  sliceMetadata: Map<string, LeaderboardSliceMetadata>
): LeaderboardDataset[] => {
  const datasets = new Map<string, LeaderboardDataset>();
  for (const [sliceId, { datasetName }] of sliceMetadata) {
    const [suiteId, datasetId] = sliceId.split('|');
    const key = `${suiteId}|${datasetId}`;
    if (!datasets.has(key)) {
      datasets.set(key, { suiteId, datasetId, datasetName: datasetName ?? datasetId });
    }
  }
  return [...datasets.values()].sort(
    (a, b) => a.suiteId.localeCompare(b.suiteId) || a.datasetName.localeCompare(b.datasetName)
  );
};

/** Every per-run observation matching `query`, paged up to `MAX_LEADERBOARD_BUCKETS` buckets. */
export const fetchObservations = async (
  scoreService: EvaluationScoreService,
  query: Query
): Promise<{ observations: LeaderboardObservation[]; truncated: boolean }> => {
  const observations: LeaderboardObservation[] = [];
  let afterKey: CompositeAfterKey | undefined;
  let bucketCount = 0;
  do {
    const response = await scoreService.search({
      ...COMPLETE_RESULTS_ONLY,
      query,
      size: 0,
      aggs: buildLeaderboardObservationsAggregation(afterKey),
    });
    const page = parseLeaderboardObservations(response.aggregations);
    observations.push(...page.observations);
    bucketCount += page.bucketCount;
    afterKey = page.bucketCount > 0 ? page.afterKey : undefined;
  } while (afterKey && bucketCount < MAX_LEADERBOARD_BUCKETS);
  return { observations, truncated: afterKey !== undefined };
};

const fetchSliceMetadata = async (
  scoreService: EvaluationScoreService,
  query: Query
): Promise<Map<string, LeaderboardSliceMetadata>> => {
  const slices = new Map<string, LeaderboardSliceMetadata>();
  let afterKey: CompositeAfterKey | undefined;
  do {
    const response = await scoreService.search({
      ...COMPLETE_RESULTS_ONLY,
      query,
      size: 0,
      aggs: buildLeaderboardSlicesAggregation(afterKey),
    });
    const page = parseLeaderboardSlices(response.aggregations);
    page.slices.forEach((metadata, sliceId) => slices.set(sliceId, metadata));
    afterKey = page.slices.size > 0 ? page.afterKey : undefined;
  } while (afterKey);
  return slices;
};

export const registerGetLeaderboardRoute = ({ router, logger, getSpaceId }: RouteDependencies) => {
  router.versioned
    .get({
      path: EVALS_LEADERBOARD_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.read] },
      },
      summary: 'Get the model leaderboard for one or more suites',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            query: buildRouteValidationWithZod(GetModelLeaderboardRequestQuery),
          },
        },
      },
      async (context, request, response) => {
        try {
          const {
            suite_ids: suiteIds = [],
            from,
            to,
            branch,
            pipelines = [],
            dataset_ids: datasetIds = [],
            include_local_runs: includeLocalRuns,
            judge_model_id: judgeModelId,
            latest_runs_per_example: latestRunsPerExample,
            min_coverage: minCoverage,
          } = request.query;

          if (suiteIds.length > MAX_LEADERBOARD_SUITES) {
            return response.badRequest({
              body: { message: `At most ${MAX_LEADERBOARD_SUITES} suites can be ranked together.` },
            });
          }
          if (pipelines.length > MAX_LEADERBOARD_PIPELINES) {
            return response.badRequest({
              body: { message: `At most ${MAX_LEADERBOARD_PIPELINES} pipelines can be selected.` },
            });
          }
          if (datasetIds.length > MAX_LEADERBOARD_DATASETS) {
            return response.badRequest({
              body: { message: `At most ${MAX_LEADERBOARD_DATASETS} datasets can be selected.` },
            });
          }

          const { evaluationScoreService } = await context.evals;
          const spaceId = getSpaceId ? await getSpaceId(request) : DEFAULT_SPACE_ID;
          const suitesFilter = {
            suiteIds,
            from,
            to,
            branch,
            pipelines,
            includeLocalRuns,
            judgeModelId,
            spaceId,
          };
          // The pickers list every suite and pipeline in the window, whatever is selected.
          const optionsQuery = buildLeaderboardFilterQuery({
            from,
            to,
            branch,
            includeLocalRuns: true,
            spaceId,
          });
          const hasSuites = suiteIds.length > 0;

          const [{ observations, truncated }, sliceMetadata, optionsResponse] = await Promise.all([
            hasSuites
              ? fetchObservations(
                  evaluationScoreService,
                  buildLeaderboardFilterQuery({ ...suitesFilter, datasetIds })
                )
              : { observations: [], truncated: false },
            // Not limited to the selected datasets, because the dataset picker lists them all.
            hasSuites
              ? fetchSliceMetadata(
                  evaluationScoreService,
                  buildLeaderboardFilterQuery(suitesFilter)
                )
              : new Map<string, LeaderboardSliceMetadata>(),
            evaluationScoreService.search({
              ...COMPLETE_RESULTS_ONLY,
              query: optionsQuery,
              size: 0,
              aggs: buildFilterOptionsAggregation(),
            }),
          ]);
          const { suites: availableSuites, pipelines: availablePipelines } = parseFilterOptions(
            optionsResponse.aggregations
          );

          if (truncated) {
            logger.warn(
              `Leaderboard for suites [${suiteIds.join(
                ', '
              )}] was truncated at ${MAX_LEADERBOARD_BUCKETS} per-run buckets.`
            );
          }

          const body: GetModelLeaderboardResponse = {
            ...buildLeaderboard(observations, sliceMetadata, {
              latestRunsPerExample,
              minCoverage,
              bootstrapSamples: DEFAULT_LEADERBOARD_BOOTSTRAP_SAMPLES,
            }),
            availableSuites,
            availablePipelines,
            availableDatasets: listDatasets(sliceMetadata),
            bootstrapSamples: DEFAULT_LEADERBOARD_BOOTSTRAP_SAMPLES,
            truncated,
          };
          return response.ok({ body });
        } catch (error) {
          logger.error(
            `Failed to build the model leaderboard: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          return response.customError({
            statusCode: 500,
            body: { message: 'Failed to build the model leaderboard' },
          });
        }
      }
    );
};
