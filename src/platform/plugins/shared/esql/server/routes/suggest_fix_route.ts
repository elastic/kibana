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
import { NO_AI_CONNECTOR_ERROR_CODE, SUGGEST_FIX_ROUTE } from '@kbn/esql-types';
import type { NlToEsqlErrorAttributes, NlToEsqlStage } from '@kbn/esql-types';
import { getRequestAbortedSignal } from '@kbn/data-plugin/server';
import type { EsqlServerPluginStart } from '../types';
import { createScopedModel, resolveConnectorId } from './helpers';
import { classifyNlError, getResultCode, getResultStatus, logNlOutcome } from './nl_outcome';

const buildSuggestFixContext = (queryString: string, errorMessage: string): string =>
  [
    'The user is in the ES|QL editor and their query has an error.',
    '',
    '<current_query>',
    queryString,
    '</current_query>',
    '',
    '<error_message>',
    errorMessage,
    '</error_message>',
    '',
    "Return a corrected ES|QL query that resolves the error while preserving the user's intent.",
  ].join('\n');

export const registerSuggestFixRoute = (
  router: IRouter,
  getStartServices: CoreSetup<EsqlServerPluginStart>['getStartServices'],
  context: PluginInitializerContext
) => {
  router.post(
    {
      path: SUGGEST_FIX_ROUTE,
      validate: {
        body: schema.object({
          queryString: schema.string({ maxLength: 50000 }),
          errorMessage: schema.string({ maxLength: 4000 }),
          errorCode: schema.maybe(schema.nullable(schema.string({ maxLength: 1000 }))),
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
      const { queryString, errorMessage } = request.body;
      const signal = getRequestAbortedSignal(request.events.aborted$);
      const outcome = {
        route: 'suggest_fix',
        mode: 'fix',
        startTime: Date.now(),
        currentQuery: queryString,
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
        const { generateEsql } = await import('@kbn/agent-builder-genai-utils');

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
        stage = 'setup';

        const result = await generateEsql({
          model,
          esClient: client,
          internalEsClient: core.elasticsearch.client.asInternalUser,
          logger,
          nlQuery: 'Fix the following ES|QL query. Return only the corrected query.',
          additionalContext: buildSuggestFixContext(queryString, errorMessage),
          execute: 'none',
          includeDatasets: true,
          includeViews: true,
        });

        const status = getResultStatus(result);
        logNlOutcome(logger, {
          ...outcome,
          code: getResultCode(status),
          stage: 'generation',
          statusCode: 200,
          status,
          attempts: result.pipelineDiagnostics?.attempts,
        });
        return response.ok({
          body: { content: result.query },
        });
      } catch (error) {
        const failureMessage = error instanceof Error ? error.message : String(error);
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
          errorMessage: failureMessage,
        });
        if (isLicenseError) {
          return response.forbidden({
            body: { message: failureMessage, attributes },
          });
        }
        return response.customError({
          statusCode: 500,
          body: { message: failureMessage, attributes },
        });
      }
    }
  );
};
