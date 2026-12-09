/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SavedObjectsErrorHelpers,
  type IKibanaResponse,
  type KibanaRequest,
  type KibanaResponseFactory,
  type SavedObjectsClientContract,
} from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { API_VERSIONS, INTERNAL_API_ACCESS } from '@kbn/evals-common';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { EVALS_API_PRIVILEGES } from '../../../common';
import {
  BUILDKITE_REQUIRED_SCOPES,
  CI_RUN_TRIGGERED_FROM,
  EVALS_CI_RUNS_MODELS_URL,
  EVALS_CI_RUNS_SUITES_URL,
  EVALS_CI_RUNS_TOKEN_URL,
  EVALS_CI_RUNS_URL,
  EVALS_CI_RUN_CANCEL_URL,
  EVALS_CI_RUN_URL,
  buildCiRunEnv,
  buildCiRunMessage,
  DEFAULT_CI_PIPELINE,
  ciPipelineQuerySchema,
  ciRunParamsSchema,
  ciRunRequestSchema,
  ciRunsListQuerySchema,
  ciSuitesQuerySchema,
  saveCiTokenRequestSchema,
  toBuildkiteBranch,
  type CiModel,
  type CiModelsResponse,
  type CiRunDetail,
  type CiRunSummary,
  type CiRunsListResponse,
  type CiSuite,
  type CiSuitesResponse,
  type CiTokenStatusResponse,
} from '../../../common/ci_runs/ci_runs';
import {
  BuildkiteApiError,
  isOwnBuild,
  toCiRunDetail,
  toCiRunSummary,
  type BuildkiteClient,
} from '../../ci_runs/buildkite_client';
import type { SuitesRegistry } from '../../ci_runs/suites_registry';
import { withShardJudges } from '../../ci_runs/shard_judges';
import {
  deleteCiToken,
  getCiTokenStatus,
  getDecryptedCiToken,
  saveCiToken,
} from '../../ci_runs/token_store';
import type { RouteDependencies } from '../register_routes';
import type { EvalsRequestHandlerContext } from '../../types';
import {
  EVALS_CI_RUNS_BASELINE_URL,
  EVALS_CI_RUN_EXPLAIN_URL,
  ciRunBaselineQuerySchema,
  ciRunExplainRequestSchema,
  toExecutionModelId,
  type CiRunBaselineResponse,
  type CiRunExplainRequest,
  type CiRunExplainResponse,
  type CiRunExplanation,
} from '../../../common/ci_runs/explain';
import {
  EXPLAIN_SYSTEM_PROMPT,
  buildExplainContext,
  buildExplainInput,
  normalizeExplanation,
  toCellKey,
  type CellScores,
  type ExplanationCache,
} from '../../ci_runs/explain';
import { findBaseline, getExecutionScores } from '../../ci_runs/run_scores';
import type { EvaluationScoreService } from '../../storage/scores/evaluation_score_service';

export interface CiRunsUser {
  username: string;
  profileUid?: string;
}

export interface CiRunsRouteDependencies {
  /** Whether the on-demand runs feature flag is on; every route 404s while it's off. */
  isEnabled: (context: EvalsRequestHandlerContext) => Promise<boolean>;
  suitesRegistry: SuitesRegistry;
  listModels: (request: KibanaRequest) => Promise<CiModel[]>;
  getTokenSoClient: () => Promise<SavedObjectsClientContract>;
  getCurrentUser: (request: KibanaRequest) => Promise<CiRunsUser | undefined>;
  createBuildkiteClient: (token: string) => BuildkiteClient;
  /** The AI connector to explain with: the requested one, else the deployment's default. */
  resolveAiConnector: (
    request: KibanaRequest,
    connectorId?: string
  ) => Promise<{ id: string; name: string } | undefined>;
  generateExplanation: (options: {
    request: KibanaRequest;
    connectorId: string;
    system: string;
    input: string;
  }) => Promise<CiRunExplanation>;
  explanationCache: ExplanationCache;
}

const DEFAULT_REF = 'main';
const RUNS_PAGE_SIZE = 30;

const NO_USER_MESSAGE =
  'Running suites in CI needs an authenticated user, so security must be enabled.';
const NO_TOKEN_MESSAGE = 'Save your Buildkite API token before running suites in CI.';
const TOKEN_REJECTED_MESSAGE =
  'Buildkite rejected your API token. It may have expired or been revoked; save a new one.';
const ENCRYPTION_UNAVAILABLE_MESSAGE =
  'Encrypted Saved Objects is not configured, so Buildkite tokens cannot be stored.';

const toErrorResponse = (
  response: KibanaResponseFactory,
  logger: Logger,
  action: string,
  error: unknown
): IKibanaResponse => {
  if (error instanceof BuildkiteApiError) {
    // A 401 from Kibana would end the user's Kibana session, so token problems are a 400.
    if (error.status === 401) {
      return response.badRequest({
        body: { message: TOKEN_REJECTED_MESSAGE, attributes: { code: 'BUILDKITE_TOKEN_INVALID' } },
      });
    }
    if (error.status === 403) {
      return response.forbidden({
        body: { message: `Buildkite denied the request: ${error.message}` },
      });
    }
    if (error.status === 404) {
      return response.notFound({ body: { message: `Not found in Buildkite: ${error.message}` } });
    }
    if (error.status === 422) {
      return response.badRequest({
        body: { message: `Buildkite rejected the build: ${error.message}` },
      });
    }
    return response.customError({
      statusCode: 502,
      body: { message: `Buildkite request failed (${error.status}): ${error.message}` },
    });
  }

  logger.error(`Failed to ${action}: ${error}`);
  if (
    SavedObjectsErrorHelpers.isSavedObjectsClientError(error) &&
    error.output.statusCode !== 401
  ) {
    return response.customError({
      statusCode: error.output.statusCode,
      body: { message: `Failed to ${action}: ${error.message}` },
    });
  }
  return response.customError({
    statusCode: 500,
    body: { message: `Failed to ${action}` },
  });
};

const toOwner = ({ profileUid, username }: CiRunsUser): string => profileUid ?? username;

export const registerCiRunsRoutes = ({
  router,
  logger,
  canEncrypt,
  getEncryptedSavedObjectsStart,
  getSpaceId,
  ciRuns,
}: RouteDependencies) => {
  if (!ciRuns) {
    return;
  }

  const {
    isEnabled,
    suitesRegistry,
    listModels,
    getTokenSoClient,
    getCurrentUser,
    createBuildkiteClient,
    resolveAiConnector,
    generateExplanation,
    explanationCache,
  } = ciRuns;

  const getUserClient = async (owner: string): Promise<BuildkiteClient | undefined> => {
    const encryptedSavedObjects = await getEncryptedSavedObjectsStart();
    const token = await getDecryptedCiToken({ encryptedSavedObjects }, owner);
    return token ? createBuildkiteClient(token) : undefined;
  };

  const loadSuites = async (ref: string): Promise<CiSuite[] | undefined> => {
    try {
      return await suitesRegistry.getSuites(ref);
    } catch (error) {
      logger.warn(`Failed to load eval suites at "${ref}": ${error}`);
      return undefined;
    }
  };

  const security = { authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.manage] } };

  router.versioned
    .get({
      path: EVALS_CI_RUNS_TOKEN_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: "Get whether the current user's Buildkite token is configured",
    })
    .addVersion(
      { version: API_VERSIONS.internal.v1, validate: false },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const user = await getCurrentUser(request);
        if (!user) {
          return response.badRequest({ body: { message: NO_USER_MESSAGE } });
        }
        try {
          const status = await getCiTokenStatus(
            { soClient: await getTokenSoClient() },
            toOwner(user)
          );
          const body: CiTokenStatusResponse = {
            configured: status.configured,
            ...(status.updatedAt ? { updated_at: status.updatedAt } : {}),
          };
          return response.ok({ body });
        } catch (error) {
          return toErrorResponse(response, logger, 'read the Buildkite token status', error);
        }
      }
    );

  router.versioned
    .put({
      path: EVALS_CI_RUNS_TOKEN_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: "Save the current user's Buildkite token",
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { body: buildRouteValidationWithZod(saveCiTokenRequestSchema) } },
      },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        if (!canEncrypt) {
          return response.customError({
            statusCode: 501,
            body: { message: ENCRYPTION_UNAVAILABLE_MESSAGE },
          });
        }
        const user = await getCurrentUser(request);
        if (!user) {
          return response.badRequest({ body: { message: NO_USER_MESSAGE } });
        }

        const { token } = request.body;
        try {
          const { scopes } = await createBuildkiteClient(token).getAccessToken();
          const missingScopes = BUILDKITE_REQUIRED_SCOPES.filter(
            (scope) => !scopes.includes(scope)
          );
          if (missingScopes.length > 0) {
            return response.badRequest({
              body: {
                message: `The Buildkite token is missing these scopes: ${missingScopes.join(', ')}.`,
              },
            });
          }

          const status = await saveCiToken(
            { soClient: await getTokenSoClient() },
            toOwner(user),
            token
          );
          logger.info(`Buildkite token saved for evals CI runs by user "${user.username}"`);
          const body: CiTokenStatusResponse = {
            configured: true,
            ...(status.updatedAt ? { updated_at: status.updatedAt } : {}),
          };
          return response.ok({ body });
        } catch (error) {
          return toErrorResponse(response, logger, 'save the Buildkite token', error);
        }
      }
    );

  router.versioned
    .delete({
      path: EVALS_CI_RUNS_TOKEN_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: "Remove the current user's Buildkite token",
    })
    .addVersion(
      { version: API_VERSIONS.internal.v1, validate: false },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const user = await getCurrentUser(request);
        if (!user) {
          return response.badRequest({ body: { message: NO_USER_MESSAGE } });
        }
        try {
          await deleteCiToken({ soClient: await getTokenSoClient() }, toOwner(user));
          return response.ok({ body: { configured: false } satisfies CiTokenStatusResponse });
        } catch (error) {
          return toErrorResponse(response, logger, 'remove the Buildkite token', error);
        }
      }
    );

  router.versioned
    .get({
      path: EVALS_CI_RUNS_SUITES_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: 'List eval suites that can run in CI at a ref',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { query: buildRouteValidationWithZod(ciSuitesQuerySchema) } },
      },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const { ref, pull_request: pullRequest } = request.query;
        const resolvedRef = pullRequest
          ? toBuildkiteBranch({ type: 'pull_request', number: pullRequest })
          : (ref ?? DEFAULT_REF);
        const suites = await loadSuites(resolvedRef);
        if (!suites) {
          return response.customError({
            statusCode: 502,
            body: { message: `Could not load eval suites at "${resolvedRef}".` },
          });
        }
        const body: CiSuitesResponse = { ref: resolvedRef, suites };
        return response.ok({ body });
      }
    );

  router.versioned
    .get({
      path: EVALS_CI_RUNS_MODELS_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: 'List the EIS models of this deployment as CI model groups',
    })
    .addVersion(
      { version: API_VERSIONS.internal.v1, validate: false },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        try {
          const body: CiModelsResponse = { models: await listModels(request) };
          return response.ok({ body });
        } catch (error) {
          return toErrorResponse(response, logger, 'list models', error);
        }
      }
    );

  router.versioned
    .post({
      path: EVALS_CI_RUNS_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: 'Start an on-demand eval suite run in Buildkite',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { body: buildRouteValidationWithZod(ciRunRequestSchema) } },
      },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const user = await getCurrentUser(request);
        if (!user) {
          return response.badRequest({ body: { message: NO_USER_MESSAGE } });
        }

        const body = request.body;
        const branch = toBuildkiteBranch(body.ref);

        try {
          const client = await getUserClient(toOwner(user));
          if (!client) {
            return response.badRequest({
              body: { message: NO_TOKEN_MESSAGE, attributes: { code: 'BUILDKITE_TOKEN_MISSING' } },
            });
          }

          const suites = await loadSuites(branch);
          if (!suites) {
            return response.customError({
              statusCode: 502,
              body: { message: `Could not load eval suites at "${branch}".` },
            });
          }

          const knownSuiteIds = new Set(suites.map(({ id }) => id));
          const unknownSuiteIds = body.suite_ids.filter((id) => !knownSuiteIds.has(id));
          if (unknownSuiteIds.length > 0) {
            return response.badRequest({
              body: {
                message: `Unknown suite(s) at "${branch}": ${unknownSuiteIds.join(', ')}.`,
              },
            });
          }

          const build = await client.createBuild({
            branch,
            message: buildCiRunMessage(body, user.username),
            env: buildCiRunEnv(body, { suites, triggeredBy: user.username }),
            metaData: { triggered_from: CI_RUN_TRIGGERED_FROM, triggered_by: user.username },
          });

          logger.info(
            `User "${user.username}" started on-demand evals build #${build.number} (${body.suite_ids.join(
              ','
            )} on ${branch})`
          );

          const summary: CiRunSummary = toCiRunSummary(build);
          return response.ok({ body: summary });
        } catch (error) {
          return toErrorResponse(response, logger, 'start the CI run', error);
        }
      }
    );

  // The client only ever talks to the on-demand pipeline, so these routes can't read other builds.
  router.versioned
    .get({
      path: EVALS_CI_RUNS_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: 'List on-demand eval suite runs',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { query: buildRouteValidationWithZod(ciRunsListQuerySchema) } },
      },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const user = await getCurrentUser(request);
        if (!user) {
          return response.badRequest({ body: { message: NO_USER_MESSAGE } });
        }
        const {
          pipeline = DEFAULT_CI_PIPELINE,
          scope = 'all',
          state,
          suite_id: suiteId,
          page = 1,
        } = request.query;
        try {
          const client = await getUserClient(toOwner(user));
          if (!client) {
            return response.badRequest({
              body: { message: NO_TOKEN_MESSAGE, attributes: { code: 'BUILDKITE_TOKEN_MISSING' } },
            });
          }
          const builds = await client.listBuilds({
            pipeline,
            page,
            perPage: RUNS_PAGE_SIZE,
            state,
          });
          const ownership =
            scope === 'mine'
              ? {
                  kibanaUsername: user.username,
                  buildkiteEmail: (await client.getAccessToken()).user?.email,
                }
              : undefined;
          // Buildkite can't filter builds by env, so ownership and suite filter each page.
          const runs = builds
            .filter((build) => !ownership || isOwnBuild(build, ownership))
            .map((build) => toCiRunSummary(build, pipeline))
            .filter(({ suite_ids: suiteIds }) => !suiteId || suiteIds.includes(suiteId));

          const body: CiRunsListResponse = {
            runs,
            page,
            has_more: builds.length === RUNS_PAGE_SIZE,
          };
          return response.ok({ body });
        } catch (error) {
          return toErrorResponse(response, logger, 'list on-demand runs', error);
        }
      }
    );

  router.versioned
    .get({
      path: EVALS_CI_RUN_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: 'Get an evals pipeline build with its steps',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            params: buildRouteValidationWithZod(ciRunParamsSchema),
            query: buildRouteValidationWithZod(ciPipelineQuerySchema),
          },
        },
      },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const user = await getCurrentUser(request);
        if (!user) {
          return response.badRequest({ body: { message: NO_USER_MESSAGE } });
        }
        try {
          const client = await getUserClient(toOwner(user));
          if (!client) {
            return response.badRequest({
              body: { message: NO_TOKEN_MESSAGE, attributes: { code: 'BUILDKITE_TOKEN_MISSING' } },
            });
          }
          const { buildNumber } = request.params;
          const { pipeline = DEFAULT_CI_PIPELINE } = request.query;
          // Annotations only add result links, so the run still loads if they can't be read.
          const [build, annotations] = await Promise.all([
            client.getBuild(buildNumber, pipeline),
            client.listAnnotations(buildNumber, pipeline).catch((annotationsError) => {
              logger.debug(
                `Could not read annotations of build #${buildNumber}: ${annotationsError}`
              );
              return [];
            }),
          ]);
          const detail = toCiRunDetail(build, annotations, pipeline);
          // The suites file at the build's commit says which shards pin their own judge.
          const suites = await loadSuites(detail.commit ?? build.branch);
          const body: CiRunDetail = suites ? withShardJudges(detail, suites) : detail;
          return response.ok({ body });
        } catch (error) {
          return toErrorResponse(response, logger, 'read the on-demand run', error);
        }
      }
    );

  router.versioned
    .post({
      path: EVALS_CI_RUN_CANCEL_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: 'Cancel an on-demand eval suite run',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { params: buildRouteValidationWithZod(ciRunParamsSchema) } },
      },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const user = await getCurrentUser(request);
        if (!user) {
          return response.badRequest({ body: { message: NO_USER_MESSAGE } });
        }
        const { buildNumber } = request.params;
        try {
          const client = await getUserClient(toOwner(user));
          if (!client) {
            return response.badRequest({
              body: { message: NO_TOKEN_MESSAGE, attributes: { code: 'BUILDKITE_TOKEN_MISSING' } },
            });
          }
          const build = await client.cancelBuild(buildNumber);
          logger.info(`User "${user.username}" canceled on-demand evals build #${buildNumber}`);
          return response.ok({ body: toCiRunSummary(build) });
        } catch (error) {
          return toErrorResponse(response, logger, 'cancel the on-demand run', error);
        }
      }
    );

  router.versioned
    .post({
      path: EVALS_CI_RUN_EXPLAIN_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: 'Explain an on-demand eval run, suite × model or step with AI',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            params: buildRouteValidationWithZod(ciRunParamsSchema),
            query: buildRouteValidationWithZod(ciPipelineQuerySchema),
            body: buildRouteValidationWithZod(ciRunExplainRequestSchema),
          },
        },
      },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const user = await getCurrentUser(request);
        if (!user) {
          return response.badRequest({ body: { message: NO_USER_MESSAGE } });
        }
        const { buildNumber } = request.params;
        const body = request.body;
        try {
          const client = await getUserClient(toOwner(user));
          if (!client) {
            return response.badRequest({
              body: { message: NO_TOKEN_MESSAGE, attributes: { code: 'BUILDKITE_TOKEN_MISSING' } },
            });
          }

          const aiConnector = await resolveAiConnector(request, body.ai_connector_id);
          if (!aiConnector) {
            return response.badRequest({
              body: {
                message:
                  'No AI connector is available to explain with. Enable the GPT-6 Luna endpoint or configure a default AI connector in this deployment.',
                attributes: { code: 'AI_CONNECTOR_MISSING' },
              },
            });
          }

          const { pipeline = DEFAULT_CI_PIPELINE } = request.query;
          const [build, annotations] = await Promise.all([
            client.getBuild(buildNumber, pipeline),
            client.listAnnotations(buildNumber, pipeline).catch(() => []),
          ]);
          const detail = toCiRunDetail(build, annotations, pipeline);

          const scopeError = findScopeError(detail, body);
          if (scopeError) {
            return response.notFound({ body: { message: scopeError } });
          }

          const { evaluationScoreService } = await context.evals;
          const spaceId = getSpaceId ? await getSpaceId(request) : DEFAULT_SPACE_ID;
          const scores =
            body.focus === 'failures'
              ? new Map<string, CellScores>()
              : await loadCellScores({
                  detail,
                  request: body,
                  scoreService: evaluationScoreService,
                  spaceId,
                  onError: (scoreError) =>
                    logger.debug(`Could not load scores for build #${buildNumber}: ${scoreError}`),
                });

          const explainContext = buildExplainContext({ detail, request: body, scores });
          const cacheKey = explanationCache.key([
            aiConnector.id,
            body.scope,
            body.focus ?? '',
            EXPLAIN_SYSTEM_PROMPT,
            explainContext,
          ]);
          const cached = body.refresh ? undefined : explanationCache.get(cacheKey);
          if (cached) {
            return response.ok({
              body: {
                explanation: cached.explanation,
                context: explainContext,
                ai_connector: aiConnector,
                generated_at: cached.generatedAt,
                cached: true,
              } satisfies CiRunExplainResponse,
            });
          }

          const explanation = normalizeExplanation(
            await generateExplanation({
              request,
              connectorId: aiConnector.id,
              system: EXPLAIN_SYSTEM_PROMPT,
              input: buildExplainInput(body, explainContext),
            })
          );
          const generatedAt = new Date().toISOString();
          explanationCache.set(cacheKey, { explanation, generatedAt });

          return response.ok({
            body: {
              explanation,
              context: explainContext,
              ai_connector: aiConnector,
              generated_at: generatedAt,
              cached: false,
            } satisfies CiRunExplainResponse,
          });
        } catch (error) {
          return toErrorResponse(response, logger, 'explain the on-demand run', error);
        }
      }
    );

  router.versioned
    .get({
      path: EVALS_CI_RUNS_BASELINE_URL,
      access: INTERNAL_API_ACCESS,
      security,
      summary: 'Get the scheduled main run a suite × model is compared with',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: { request: { query: buildRouteValidationWithZod(ciRunBaselineQuerySchema) } },
      },
      async (context, request, response) => {
        if (!(await isEnabled(context))) {
          return response.notFound();
        }
        const { suite_id: suiteId, model_id: modelId } = request.query;
        try {
          const { evaluationScoreService } = await context.evals;
          const spaceId = getSpaceId ? await getSpaceId(request) : DEFAULT_SPACE_ID;
          const baseline = await findBaseline(evaluationScoreService, {
            suiteId,
            modelId,
            spaceId,
          });
          return response.ok({
            body: { baseline: baseline ?? null } satisfies CiRunBaselineResponse,
          });
        } catch (error) {
          return toErrorResponse(response, logger, 'find the baseline run', error);
        }
      }
    );
};

/** A not-found message when the requested suite, model or step isn't part of the run. */
const findScopeError = (
  detail: CiRunDetail,
  { scope, suite_id: suiteId, connector_id: connectorId, job_id: jobId }: CiRunExplainRequest
): string | undefined => {
  if (scope === 'run') return undefined;
  const cell = detail.suites
    .find(({ suite_id: id }) => id === suiteId)
    ?.cells.find(({ connector_id: id }) => id === connectorId);
  if (!cell) return `Suite ${suiteId} has no model ${connectorId} in build #${detail.number}.`;
  if (scope === 'shard' && !cell.shards.some(({ id }) => id === jobId)) {
    return `Step ${jobId} is not part of ${suiteId} / ${connectorId} in build #${detail.number}.`;
  }
  return undefined;
};

const MAX_SCORED_CELLS = 10;

/** Scores of the cells in scope and of their latest scheduled main run; missing scores are left out. */
const loadCellScores = async ({
  detail,
  request: { scope, suite_id: suiteId, connector_id: connectorId },
  scoreService,
  spaceId,
  onError,
}: {
  detail: CiRunDetail;
  request: CiRunExplainRequest;
  scoreService: Pick<EvaluationScoreService, 'search'>;
  spaceId: string;
  onError: (error: unknown) => void;
}): Promise<Map<string, CellScores>> => {
  const cells = detail.suites
    .flatMap(({ suite_id: id, cells: suiteCells }) =>
      suiteCells.map((cell) => ({ suiteId: id, cell }))
    )
    .filter(
      ({ suiteId: id, cell }) =>
        Boolean(cell.execution_id) &&
        (scope === 'run' || (id === suiteId && cell.connector_id === connectorId))
    )
    .slice(0, MAX_SCORED_CELLS);

  const entries = await Promise.all(
    cells.map(async ({ suiteId: id, cell }): Promise<[string, CellScores]> => {
      const executionId = cell.execution_id as string;
      try {
        const current = await getExecutionScores(scoreService, { executionId, spaceId });
        const modelId = toExecutionModelId(executionId);
        const baselineRun =
          current.length > 0 && modelId
            ? await findBaseline(scoreService, {
                suiteId: id,
                modelId,
                spaceId,
                excludeBuildId: detail.id,
              })
            : undefined;
        const baseline = baselineRun
          ? await getExecutionScores(scoreService, {
              executionId: baselineRun.execution_id,
              spaceId,
            })
          : undefined;
        return [toCellKey(id, cell.connector_id), { current, baseline, baselineRun }];
      } catch (error) {
        onError(error);
        return [toCellKey(id, cell.connector_id), {}];
      }
    })
  );
  return new Map(entries);
};
