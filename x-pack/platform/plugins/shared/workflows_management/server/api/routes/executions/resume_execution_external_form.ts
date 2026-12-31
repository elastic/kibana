/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { schema } from '@kbn/config-schema';
import type {
  IKibanaResponse,
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
} from '@kbn/core/server';
import {
  EXTERNAL_RESUME_FORM_APP_PATH,
  EXTERNAL_RESUME_FORM_INTERNAL_API_PATH,
  fillExternalResumePath,
  MAX_HITL_EXTERNAL_RESUME_TOKEN_LENGTH,
} from '@kbn/workflows';
import type { WorkflowFormSubmitErrorAttributes } from '@kbn/workflows/common/forms';
import { WORKFLOW_FORM_BODY_MAX_BYTES } from '@kbn/workflows/common/forms';
import { EXTERNAL_RESUME_FORM_API_PATH } from '@kbn/workflows/server';
import {
  EXTERNAL_RESUME_HTML_HEADERS,
  EXTERNAL_RESUME_ROUTE_OPTIONS,
  EXTERNAL_RESUME_SECURITY,
  EXTERNAL_RESUME_UNEXPECTED_ERROR_MESSAGE,
  getExternalResumeErrorResponse,
  handleExternalResumeError,
} from './external_resume_route_helpers';
import { FORM_INVALID_INPUT_MESSAGE } from '../../../forms/form_submission';
import type { WorkflowsRequestHandlerContext } from '../../../types';
import { ExternalResumeError } from '../../external_resume/external_resume_error';
import { resolveExternalResumeCredentials } from '../../external_resume/external_resume_service';
import type { RouteDependencies } from '../types';
import { API_VERSION } from '../utils/route_constants';
import { withAvailabilityCheck } from '../utils/with_availability_check';

const EXTERNAL_RESUME_ID_PARAM_MAX_LENGTH = 128;
const EXTERNAL_RESUME_FORM_FIELD_NAME_MAX_LENGTH = 256;

const externalResumeFormParamsSchema = schema.object({
  executionId: schema.string({
    maxLength: EXTERNAL_RESUME_ID_PARAM_MAX_LENGTH,
    meta: { description: 'Workflow execution ID' },
  }),
  stepId: schema.string({
    maxLength: EXTERNAL_RESUME_ID_PARAM_MAX_LENGTH,
    meta: { description: 'Workflow step execution ID' },
  }),
});

const externalResumeFormQuerySchema = schema.object({
  token: schema.string({
    minLength: 1,
    maxLength: MAX_HITL_EXTERNAL_RESUME_TOKEN_LENGTH,
    meta: { description: 'The resume token authenticating this request.' },
  }),
});

// The public form route keeps its published contract: an empty token passes validation, and the
// handler answers it with the invalid link page, as before the form app.
const legacyExternalResumeFormQuerySchema = schema.object({
  token: schema.string({
    maxLength: MAX_HITL_EXTERNAL_RESUME_TOKEN_LENGTH,
    meta: {
      description:
        'The resume token from the form link. Kibana checks whether the token is still valid when you follow the redirect.',
    },
  }),
});

type ExternalResumeFormParams = typeof externalResumeFormParamsSchema.type;
type ExternalResumeFormQuery = typeof externalResumeFormQuerySchema.type;

// Kibana answers a 401 on the app URL or its API with a login redirect, so a wrong, used, or
// expired link gets a 404 there, like a workflow form.
const APP_ERROR_OPTIONS = { missStatusCode: 404 };

// The form definition and the visitor's answers must not stay in a shared cache.
const JSON_NO_STORE_HEADERS = { 'cache-control': 'no-store' };

// The URL holds the resume token: no cache keeps the response.
const EXTERNAL_RESUME_FORM_APP_HEADERS = {
  'cache-control': EXTERNAL_RESUME_HTML_HEADERS['cache-control'],
};

const getFormRequest = (
  request: KibanaRequest<ExternalResumeFormParams, ExternalResumeFormQuery, unknown>
) => ({
  token: request.query.token,
  executionId: request.params.executionId,
  stepId: request.params.stepId,
  spaceId: request.spaceId,
});

/** A JSON error for the form app. A hidden reason gets the same 404 as a wrong token. */
const jsonError = (
  response: KibanaResponseFactory,
  error: unknown,
  logger: Logger
): IKibanaResponse => {
  if (error instanceof ExternalResumeError) {
    const { statusCode, message } = getExternalResumeErrorResponse(
      error,
      logger,
      APP_ERROR_OPTIONS
    );
    return response.customError({
      statusCode,
      body: { message },
      headers: JSON_NO_STORE_HEADERS,
    });
  }
  logger.debug(
    () => `External resume failed: ${error instanceof Error ? error.message : String(error)}`
  );
  return response.customError({
    statusCode: 500,
    body: { message: EXTERNAL_RESUME_UNEXPECTED_ERROR_MESSAGE },
    headers: JSON_NO_STORE_HEADERS,
  });
};

/**
 * The old form link, sent before the form app rendered it. It redirects to the app, so links
 * in notifications that are already sent keep working.
 */
export function registerExternalResumeFormRoute(deps: RouteDependencies) {
  const { router, logger } = deps;

  router.versioned
    .get({
      path: EXTERNAL_RESUME_FORM_API_PATH,
      access: 'public',
      security: EXTERNAL_RESUME_SECURITY,
      summary: 'Get the external input form for a paused workflow execution',
      description:
        'Redirects to the form for submitting external input to a paused waitForInput step. Does not resume the execution.',
      options: EXTERNAL_RESUME_ROUTE_OPTIONS,
    })
    .addVersion(
      {
        version: API_VERSION,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, '../examples/resume_execution_external_form.yaml'),
        },
        validate: {
          request: {
            params: externalResumeFormParamsSchema,
            query: legacyExternalResumeFormQuerySchema,
          },
        },
      },
      async (context, request, response) => {
        const { executionId, stepId } = request.params;
        let token: string;
        try {
          ({ token } = resolveExternalResumeCredentials(request.query));
        } catch (error) {
          return handleExternalResumeError(response, error, logger);
        }
        const formPath = fillExternalResumePath(EXTERNAL_RESUME_FORM_APP_PATH, {
          executionId,
          stepId,
        });
        const query = new URLSearchParams({ token });
        return response.redirected({
          headers: {
            location: `${request.basePath}${formPath}?${query.toString()}`,
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
          },
        });
      }
    );
}

/**
 * The form of a `waitForInput` step in the form app: the app URL and its JSON API. The resume
 * token in the query is the only credential, and the server checks it on every request.
 */
export function registerExternalResumeFormAppRoutes(deps: RouteDependencies) {
  const { router, httpResources, api, logger } = deps;

  // The form URL serves the app shell. The token is checked first, so a wrong or used link gets
  // the error page at once and never loads the app.
  httpResources.register<
    ExternalResumeFormParams,
    ExternalResumeFormQuery,
    unknown,
    WorkflowsRequestHandlerContext
  >(
    {
      path: EXTERNAL_RESUME_FORM_APP_PATH,
      security: EXTERNAL_RESUME_SECURITY,
      options: { access: 'public', excludeFromOAS: true },
      validate: { params: externalResumeFormParamsSchema, query: externalResumeFormQuerySchema },
    },
    async (context, request, response) => {
      try {
        await api.getExternalResumeFormDefinition(getFormRequest(request));
      } catch (error) {
        return handleExternalResumeError(response, error, logger, APP_ERROR_OPTIONS);
      }
      // No session is read here, so every visitor gets the anonymous app, also a Kibana user.
      return response.renderAnonymousCoreApp({ headers: EXTERNAL_RESUME_FORM_APP_HEADERS });
    }
  );

  router.get(
    {
      path: EXTERNAL_RESUME_FORM_INTERNAL_API_PATH,
      security: EXTERNAL_RESUME_SECURITY,
      options: { access: 'internal', excludeFromOAS: true },
      validate: { params: externalResumeFormParamsSchema, query: externalResumeFormQuerySchema },
    },
    withAvailabilityCheck(
      async (context, request, response) => {
        try {
          const definition = await api.getExternalResumeFormDefinition(getFormRequest(request));
          return response.ok({ body: definition, headers: JSON_NO_STORE_HEADERS });
        } catch (error) {
          return jsonError(response, error, logger);
        }
      },
      { bootstrapExecutionDataViews: false }
    )
  );

  router.post(
    {
      path: EXTERNAL_RESUME_FORM_INTERNAL_API_PATH,
      security: EXTERNAL_RESUME_SECURITY,
      options: {
        access: 'internal',
        excludeFromOAS: true,
        body: { maxBytes: WORKFLOW_FORM_BODY_MAX_BYTES, accepts: ['application/json'] },
      },
      validate: {
        params: externalResumeFormParamsSchema,
        query: externalResumeFormQuerySchema,
        // The step schema checks each value. This only bounds the field names.
        body: schema.recordOf(
          schema.string({ maxLength: EXTERNAL_RESUME_FORM_FIELD_NAME_MAX_LENGTH }),
          schema.any()
        ),
      },
    },
    withAvailabilityCheck(
      async (context, request, response) => {
        try {
          const result = await api.submitExternalResumeForm({
            ...getFormRequest(request),
            values: request.body,
            request,
          });
          if (result.status === 'invalid') {
            const attributes: WorkflowFormSubmitErrorAttributes = { issues: result.issues };
            return response.badRequest({
              body: { message: FORM_INVALID_INPUT_MESSAGE, attributes },
              headers: JSON_NO_STORE_HEADERS,
            });
          }
          // The visitor gets no execution id: it names a run they cannot see.
          return response.ok({ body: { submitted: true }, headers: JSON_NO_STORE_HEADERS });
        } catch (error) {
          return jsonError(response, error, logger);
        }
      },
      { bootstrapExecutionDataViews: false }
    )
  );
}
