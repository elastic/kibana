/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { schema } from '@kbn/config-schema';
import type { CoreSetup, IRouter, PluginInitializerContext } from '@kbn/core/server';
import { NL_TO_ESQL_ROUTE, NO_AI_CONNECTOR_ERROR_CODE } from '@kbn/esql-types';
import type { NlToEsqlErrorAttributes, NlToEsqlResponse, NlToEsqlStage } from '@kbn/esql-types';
import { getRequestAbortedSignal } from '@kbn/data-plugin/server';
import type { EsqlServerPluginStart } from '../types';
import { createScopedModel, resolveConnectorId } from './helpers';
import { classifyNlError, getResultCode, getResultStatus, logNlOutcome } from './nl_outcome';

const MAX_NL_INSTRUCTION_LENGTH = 2000;

/**
 * Builds additional context for {@link generateEsql} when the request is not a completion.
 * Always includes index-selection guidance so that the index discovery LLM prioritizes
 * explicitly named sources (e.g. "logstash", "nginx") over incidental field-name matches.
 */
const buildNlToEsqlAdditionalContext = (currentQuery: string): string => {
  const parts: string[] = [
    'Index selection guidance:',
    '- If the instruction explicitly names a technology, product, or data source (e.g. "logstash", "nginx", "apache", "metrics"), prefer indices whose names contain that keyword over indices that merely have matching field names.',
    '- Treat a bare word like "logstash" as an explicit index name hint: prefer indices whose names start with or contain that word.',
    '- An ES|QL view is a valid source. If the instruction names a view, select that view rather than reporting that no index exists.',
    '- An external ES|QL dataset is a valid source. If the instruction names a dataset, select that dataset rather than reporting that no index exists.',
  ];

  if (currentQuery) {
    parts.push(
      '',
      'The user is in the ES|QL editor. Below is their current query.',
      'If the request is about changing, extending, or fixing that query, treat it as the starting point.',
      'If the request is for a new or unrelated query, you may produce a full replacement.',
      '',
      '<current_query>',
      currentQuery,
      '</current_query>'
    );
  }

  return parts.join('\n');
};

export const registerNLtoESQLRoute = (
  router: IRouter,
  getStartServices: CoreSetup<EsqlServerPluginStart>['getStartServices'],
  context: PluginInitializerContext
) => {
  router.post(
    {
      path: NL_TO_ESQL_ROUTE,
      validate: {
        body: schema.object({
          nlInstruction: schema.string({ maxLength: MAX_NL_INSTRUCTION_LENGTH }),
          currentQuery: schema.maybe(schema.string({ maxLength: 50000 })),
          isCompletion: schema.maybe(schema.boolean()),
        }),
      },
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the scoped ES client',
        },
      },
    },
    async (requestHandlerContext, request, response) => {
      const logger = context.logger.get();
      const { nlInstruction, currentQuery, isCompletion } = request.body;
      const trimmedCurrent = currentQuery?.trim();
      const isCompletionRequest = Boolean(isCompletion && trimmedCurrent);
      const signal = getRequestAbortedSignal(request.events.aborted$);
      const outcome = {
        route: 'nl_to_esql',
        mode: isCompletionRequest ? 'completion' : 'full',
        startTime: Date.now(),
        currentQuery: trimmedCurrent,
      } as const;
      let stage: NlToEsqlStage = 'connector';
      try {
        const core = await requestHandlerContext.core;
        const client = core.elasticsearch.client.asCurrentUser;
        const [, { inference, searchInferenceEndpoints }] = await getStartServices();

        if (!inference) {
          logNlOutcome(logger, {
            ...outcome,
            code: 'inference_unavailable',
            stage,
            statusCode: 503,
          });
          return response.customError({
            statusCode: 503,
            body: {
              message: 'Inference plugin is unavailable.',
              attributes: { code: 'inference_unavailable' },
            },
          });
        }

        // Load after the inference guard: @kbn/agent-builder-genai-utils pulls in
        // inference-plugin code and must not run when that package is omitted.
        const { generateEsql, generateEsqlCompletion } = await import(
          '@kbn/agent-builder-genai-utils'
        );

        const connectorId = await resolveConnectorId({
          inference,
          request,
          searchInferenceEndpoints,
        });

        if (!connectorId) {
          logNlOutcome(logger, {
            ...outcome,
            code: NO_AI_CONNECTOR_ERROR_CODE,
            stage,
            statusCode: 400,
          });
          return response.badRequest({
            body: {
              message: 'No AI connector available.',
              attributes: { code: NO_AI_CONNECTOR_ERROR_CODE },
            },
          });
        }

        const model = await createScopedModel({ inference, request, connectorId });
        stage = isCompletionRequest ? 'completion' : 'setup';

        if (isCompletionRequest) {
          const { content, replacesNext } = await generateEsqlCompletion({
            model,
            esClient: client,
            logger,
            nlInstruction,
            currentQuery: trimmedCurrent ?? '',
            signal,
          });
          logNlOutcome(logger, {
            ...outcome,
            code: content ? 'ok' : 'no_query',
            stage,
            statusCode: 200,
          });
          return response.ok({
            body: { content, replacesNext },
          });
        }

        const additionalContext = buildNlToEsqlAdditionalContext(trimmedCurrent ?? '');

        const result = await generateEsql({
          model,
          esClient: client,
          internalEsClient: core.elasticsearch.client.asInternalUser,
          logger,
          nlQuery: nlInstruction,
          additionalContext,
          execute: 'none',
          includeDatasets: true,
          includeViews: true,
        });

        const status = getResultStatus(result);
        const attempts = result.pipelineDiagnostics?.attempts;
        logNlOutcome(logger, {
          ...outcome,
          code: getResultCode(status),
          stage: 'generation',
          statusCode: 200,
          status,
          attempts,
        });
        const body: NlToEsqlResponse = {
          content: result.query,
          status,
          ...(attempts !== undefined ? { pipeline: { attempts } } : {}),
        };
        return response.ok({ body });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        const isLicenseError =
          error instanceof Error &&
          'reason' in error &&
          typeof (error as { reason: string }).reason === 'string' &&
          (error as { reason: string }).reason.startsWith('license_');
        const { code, stage: errorStage, errorType } = classifyNlError(error, signal.aborted);
        const failedStage = errorStage ?? stage;
        const attributes: NlToEsqlErrorAttributes = { code, stage: failedStage };
        logNlOutcome(logger, {
          ...outcome,
          code,
          stage: failedStage,
          statusCode: isLicenseError ? 403 : 500,
          errorType,
          errorMessage,
        });
        if (isLicenseError) {
          return response.forbidden({
            body: { message: errorMessage, attributes },
          });
        }
        return response.customError({
          statusCode: 500,
          body: { message: errorMessage, attributes },
        });
      }
    }
  );
};
