/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isValidTraceId } from '@opentelemetry/api';
import type { ElasticsearchClient, KibanaResponseFactory } from '@kbn/core/server';
import {
  API_VERSIONS,
  EVALS_VALIDATE_URL,
  INTERNAL_API_ACCESS,
  ValidateRequestBody,
  type MultiTurnEvaluationSubject,
  type ValidateResponse,
} from '@kbn/evals-common';
import { resolveScopeConfig, selectTurns } from '@kbn/evals-runner';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { z } from '@kbn/zod/v4';
import { EVALS_API_PRIVILEGES } from '../../../common';
import { normalizeEvidence } from '../../evaluators/evidence/evidence_service';
import { getInstrumentationProfile } from '../../evaluators/evidence/resolve_instrumentation';
import { getIssuePath } from '../../evaluators/evidence/schema_issues';
import { createTraceAccessor } from '../../evaluators/trace_accessor';
import type { EvaluatorDefinition } from '../../evaluators/types';
import { mergeRounds, toTranscript } from '../../evaluation/execute_multi_turn';
import type { RouteDependencies } from '../register_routes';

const getUnmetPaths = (error: z.ZodError): string[] => [
  ...new Set(error.issues.map((issue) => getIssuePath(issue.path))),
];

const getRemediation = (unmetPaths: string[], profile: string): string | undefined => {
  if (unmetPaths.length === 0) {
    return undefined;
  }

  if (profile !== 'elastic-inference') {
    return 'evidence not present in trace';
  }

  const remediationByPathPrefix: Record<string, string> = {
    'response.message': 'enable includeLlmResponses',
    'input.message': 'enable includeUserPrompts',
    steps: 'enable includeToolDetails',
  };

  for (const [prefix, remediation] of Object.entries(remediationByPathPrefix)) {
    if (unmetPaths.some((path) => path === prefix || path.startsWith(`${prefix}.`))) {
      return remediation;
    }
  }

  return 'evidence not present in trace';
};

/**
 * Checks each evaluator's evidence requirements against every turn it would grade at its
 * scope. Like single-turn subjects, it doesn't wait for traces; unmet paths are prefixed
 * with the turn id.
 */
const validateMultiTurnSubject = async ({
  subject,
  resolvedEvaluators,
  esClient,
  response,
}: {
  subject: MultiTurnEvaluationSubject;
  resolvedEvaluators: EvaluatorDefinition[];
  esClient: ElasticsearchClient;
  response: KibanaResponseFactory;
}) => {
  if (!subject.turns.every(({ trace_ids: traceIds }) => traceIds.every(isValidTraceId))) {
    return response.badRequest({
      body: { message: 'Invalid trace_id: must be a 32-character hex string' },
    });
  }

  const activeProfile = subject.instrumentation?.profile ?? 'elastic-inference';
  const mapping = getInstrumentationProfile(activeProfile);
  const transcript = toTranscript(subject);
  const roundByTurn = new Map(
    await Promise.all(
      subject.turns.map(
        async ({ turn_id: turnId, trace_ids: traceIds }) =>
          [
            turnId,
            mergeRounds(
              await Promise.all(
                traceIds.map((traceId) =>
                  normalizeEvidence(createTraceAccessor({ traceId, esClient }), mapping)
                )
              )
            ),
          ] as const
      )
    )
  );

  const results: ValidateResponse['evaluators'] = [];
  for (const definition of resolvedEvaluators) {
    const base = { name: definition.name, version: definition.version };
    const { evidenceSchema } = definition;
    if (!evidenceSchema) {
      results.push({ ...base, ready: true, unmet: [] });
      continue;
    }

    const config = resolveScopeConfig({
      defaultScope: definition.defaultScope,
      override: subject.scope,
    });
    let turns;
    try {
      turns = selectTurns(transcript, config);
    } catch (error) {
      return response.badRequest({ body: { message: (error as Error).message } });
    }
    // The whole conversation is graded with the final turn's evidence.
    const gradedTurns = config.scope === 'conversation' ? turns.slice(-1) : turns;

    const unmetPaths = gradedTurns.flatMap(({ id }) => {
      const parsed = evidenceSchema.safeParse(roundByTurn.get(id));
      return parsed.success ? [] : getUnmetPaths(parsed.error).map((path) => ({ id, path }));
    });
    const remediation = getRemediation(
      unmetPaths.map(({ path }) => path),
      activeProfile
    );
    results.push({
      ...base,
      ready: unmetPaths.length === 0,
      unmet: unmetPaths.map(({ id, path }) => `${id}: ${path}`),
      ...(remediation ? { remediation } : {}),
    });
  }

  return response.ok({ body: { evaluators: results } });
};

export const registerValidateRoute = ({
  router,
  evaluatorRegistry,
  getSpaceId,
}: RouteDependencies) => {
  router.versioned
    .post({
      path: EVALS_VALIDATE_URL,
      access: INTERNAL_API_ACCESS,
      enableQueryVersion: true,
      security: {
        authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.manage] },
      },
      summary: 'Validate evaluator evidence requirements against a trace',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            body: buildRouteValidationWithZod(ValidateRequestBody),
          },
        },
      },
      async (context, request, response) => {
        const { subject, evaluators } = request.body;

        if (subject.mode === 'single-turn' && subject.traces.length !== 1) {
          return response.badRequest({
            body: { message: 'single-turn mode requires exactly one trace' },
          });
        }

        const spaceId = getSpaceId ? await getSpaceId(request) : DEFAULT_SPACE_ID;
        const scopedRegistry = evaluatorRegistry.asScoped({ spaceId });

        const resolvedEvaluators: Array<{
          config: (typeof evaluators)[number];
          definition: EvaluatorDefinition;
        }> = [];
        for (const config of evaluators) {
          const definition = await scopedRegistry.get(config.name, config.version);
          if (!definition) {
            const message = config.version
              ? `Evaluator not found: ${config.name}@${config.version}`
              : `Evaluator not found: ${config.name}`;
            return response.badRequest({ body: { message } });
          }
          resolvedEvaluators.push({ config, definition });
        }

        const coreContext = await context.core;
        if (subject.mode === 'multi-turn') {
          return validateMultiTurnSubject({
            subject,
            resolvedEvaluators: resolvedEvaluators.map(({ definition }) => definition),
            // Read under the caller's privileges, like single-turn subjects.
            esClient: coreContext.elasticsearch.client.asCurrentUser,
            response,
          });
        }

        const [{ trace_id: traceId }] = subject.traces;
        if (!isValidTraceId(traceId)) {
          return response.badRequest({
            body: { message: 'Invalid trace_id: must be a 32-character hex string' },
          });
        }

        const activeProfile = subject.instrumentation?.profile ?? 'elastic-inference';
        const resolvedMapping = getInstrumentationProfile(activeProfile);

        const traceAccessor = createTraceAccessor({
          traceId,
          // Reports only whether evidence is present, but that is still the caller asking
          // about a trace, so it reads under their privileges like `_test` and
          // `_resolve_instrumentation`.
          esClient: coreContext.elasticsearch.client.asCurrentUser,
        });

        // A dry run, so it neither waits for the trace nor requires one to exist: callers use
        // it to check whether an evaluator's evidence requirements *could* be satisfied, and
        // an absent trace is reported per evaluator as unmet rather than as a failed request.
        const round = await normalizeEvidence(traceAccessor, resolvedMapping);

        const validationResults: ValidateResponse['evaluators'] = resolvedEvaluators.map(
          ({ definition }) => {
            if (!definition.evidenceSchema) {
              return {
                name: definition.name,
                version: definition.version,
                ready: true,
                unmet: [],
              };
            }

            const parsed = definition.evidenceSchema.safeParse(round);
            if (parsed.success) {
              return {
                name: definition.name,
                version: definition.version,
                ready: true,
                unmet: [],
              };
            }

            const unmet = getUnmetPaths(parsed.error);
            const remediation = getRemediation(unmet, activeProfile);

            return {
              name: definition.name,
              version: definition.version,
              ready: false,
              unmet,
              ...(remediation ? { remediation } : {}),
            };
          }
        );

        return response.ok({
          body: {
            evaluators: validationResults,
          },
        });
      }
    );
};
