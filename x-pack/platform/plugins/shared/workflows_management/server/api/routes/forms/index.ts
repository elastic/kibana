/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ReplaySubject } from 'rxjs';
import type { Readable } from 'stream';
import { schema } from '@kbn/config-schema';
import type { IKibanaResponse, KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import type { WorkflowFormSubmitErrorAttributes } from '@kbn/workflows/common/forms';
import {
  WORKFLOW_FORM_API_PATH,
  WORKFLOW_FORM_FILE_MAX_BYTES,
  WORKFLOW_FORM_FILE_NAME_HEADER,
  WORKFLOW_FORM_FILE_TYPE_HEADER,
  WORKFLOW_FORM_FILES_API_PATH,
  WORKFLOW_FORM_PATH,
} from '@kbn/workflows/common/forms';
import { registerFormManagementRoutes } from './form_management_routes';
import { isLicenseValid } from '../../../availability/is_license_valid';
import {
  createFormRateLimits,
  getFormKey,
  limitFormRequest,
} from '../../../forms/form_rate_limits';
import { decodeFormLinkId } from '../../../forms/form_secret';
import type { FormRequest, FormResult, FormSubmissionDeps } from '../../../forms/form_submission';
import {
  FORM_INVALID_INPUT_MESSAGE,
  FORM_NOT_FOUND_HTML,
  FORM_NOT_FOUND_MESSAGE,
  FORM_RATE_LIMITED_HTML,
  FORM_RATE_LIMITED_MESSAGE,
  formNotFound,
  getFormDefinition,
  getFormShell,
  submitForm,
  uploadFormFile,
} from '../../../forms/form_submission';
import type { WorkflowsRequestHandlerContext } from '../../../types';
import { EXTERNAL_RESUME_HTML_HEADERS } from '../executions/external_resume_route_helpers';
import type { RouteDependencies } from '../types';

const FORM_BODY_MAX_BYTES = 64 * 1024;
const FORM_FIELD_NAME_MAX_LENGTH = 256;

// A link id of the wrong form gets the same 404 as a wrong one, so the schema only bounds it.
const formParamsSchema = schema.object({
  formLinkId: schema.string({ minLength: 1, maxLength: 128 }),
});

type FormParams = typeof formParamsSchema.type;

// The secret in the URL is the credential. Kibana answers a 401 with a login redirect, so the
// routes never ask for a session, ignore one, and answer every miss with the same 404.
const FORM_SECURITY = {
  authc: {
    enabled: false,
    reason: 'A workflow form is public: the secret in the URL authorizes the request.',
  },
  authz: {
    enabled: false,
    reason: 'A workflow form authorizes by matching the secret hash of the form.',
  },
} as const;

// The visitor's answers and the form definition must not stay in a shared cache.
const JSON_NO_STORE_HEADERS = { 'cache-control': 'no-store' };

// The license and offering gate of the other workflow routes. A form answers it with the same 404.
const isAvailable = async (context: WorkflowsRequestHandlerContext): Promise<boolean> => {
  const [{ isWorkflowsAvailable }, { license }] = await Promise.all([
    context.workflows,
    context.licensing,
  ]);
  return isWorkflowsAvailable && license.isAvailable && license.isActive && isLicenseValid(license);
};

/** Turns a form result into a JSON response. Every miss gets the same 404 body. */
const respondJson = (response: KibanaResponseFactory, result: FormResult): IKibanaResponse => {
  switch (result.status) {
    case 'definition':
      return response.ok({ body: result.definition, headers: JSON_NO_STORE_HEADERS });
    case 'uploaded':
      return response.ok({ body: result.upload, headers: JSON_NO_STORE_HEADERS });
    case 'submitted':
      // The visitor gets no execution id: it names a run they cannot see.
      return response.ok({ body: { submitted: true }, headers: JSON_NO_STORE_HEADERS });
    case 'invalid': {
      const attributes: WorkflowFormSubmitErrorAttributes = { issues: result.issues };
      return response.badRequest({
        body: { message: FORM_INVALID_INPUT_MESSAGE, attributes },
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    case 'rate_limited':
      return response.customError({
        statusCode: 429,
        body: { message: FORM_RATE_LIMITED_MESSAGE },
        headers: { ...JSON_NO_STORE_HEADERS, 'retry-after': String(result.retryAfterSeconds) },
      });
    default:
      return response.notFound({
        body: { message: FORM_NOT_FOUND_MESSAGE },
        headers: JSON_NO_STORE_HEADERS,
      });
  }
};

/** Registers the form routes. Only with `workflowsManagement.forms.enabled`. */
export function registerFormRoutes(routeDeps: RouteDependencies) {
  const { router, httpResources, workflowsService, audit, logger, config, getFileService } =
    routeDeps;
  registerFormManagementRoutes(routeDeps);

  const limits = createFormRateLimits(config.forms);

  const deps: FormSubmissionDeps = {
    areFormsEnabled: () => workflowsService.areFormsEnabled(),
    resolveWorkflowForm: (form, secret) => workflowsService.resolveWorkflowForm(form, secret),
    executeWorkflowAsServiceAccount: async (workflow, context) =>
      (await workflowsService.getWorkflowsExecutionEngine()).executeWorkflowAsServiceAccount(
        workflow,
        context
      ),
    consumeSubmitBudget: (ref) => limits.limiter.consume('submissions', getFormKey(ref)),
    consumeUploadBudget: (ref) => limits.limiter.consume('uploads', getFormKey(ref)),
    getFileService,
  };

  /** Resolves one form request, fails closed, and audits it. */
  const handle = async (
    kind: 'view' | 'load' | 'submit' | 'upload',
    context: WorkflowsRequestHandlerContext,
    request: KibanaRequest<FormParams, unknown, unknown>,
    run: (formRequest: FormRequest) => Promise<FormResult>
  ): Promise<FormResult> => {
    const { spaceId } = request;
    const link = decodeFormLinkId(request.params.formLinkId);
    // A malformed link id names no form: it never takes an in-flight slot or reaches Elasticsearch.
    // Fails closed: an unexpected error looks like any other miss to the visitor.
    const result = !link
      ? formNotFound('form_not_found')
      : await limitFormRequest({
          limits,
          form: { spaceId, formObjectId: link.formObjectId },
          run: async () =>
            (await isAvailable(context))
              ? run({ spaceId, ...link })
              : formNotFound('forms_disabled'),
        });
    const { ref } = result;
    const error = result.status === 'not_found' ? result.error : undefined;
    if (error) {
      const form = ref ? `[workflowId=${ref.workflowId}]` : `[space=${spaceId}]`;
      logger.warn(`Workflow form request failed ${form}: ${error}`);
    }
    // One audit event per visit: the form load and the submit. Opening the form URL is audited
    // only when it fails, so a wrong link still shows. The shell itself holds no form data.
    if (kind === 'view' && result.status === 'shell') {
      return result;
    }
    audit.logFormRequest(request, {
      kind,
      ref,
      spaceId,
      outcome: result.outcome,
      reason: result.reason,
      executionId: result.status === 'submitted' ? result.executionId : undefined,
      error,
    });
    return result;
  };

  // The form URL serves the app shell. The secret is checked first, so a wrong URL gets the
  // 404 form at once and never loads the app.
  httpResources.register<FormParams, unknown, unknown, WorkflowsRequestHandlerContext>(
    {
      path: WORKFLOW_FORM_PATH,
      security: FORM_SECURITY,
      options: { access: 'public', excludeFromOAS: true },
      validate: { params: formParamsSchema },
    },
    async (context, request, response) => {
      const result = await handle('view', context, request, (formRequest) =>
        getFormShell(deps, formRequest)
      );
      if (result.status === 'shell') {
        // No session is read here, so every visitor gets the anonymous app, also a Kibana user.
        return response.renderAnonymousCoreApp();
      }
      if (result.status === 'rate_limited') {
        return response.custom({
          statusCode: 429,
          bypassErrorFormat: true,
          body: FORM_RATE_LIMITED_HTML,
          headers: {
            ...EXTERNAL_RESUME_HTML_HEADERS,
            'retry-after': String(result.retryAfterSeconds),
          },
        });
      }
      return response.custom({
        statusCode: 404,
        bypassErrorFormat: true,
        body: FORM_NOT_FOUND_HTML,
        headers: EXTERNAL_RESUME_HTML_HEADERS,
      });
    }
  );

  router.get(
    {
      path: WORKFLOW_FORM_API_PATH,
      security: FORM_SECURITY,
      options: { access: 'internal', excludeFromOAS: true },
      validate: { params: formParamsSchema },
    },
    async (context, request, response) =>
      respondJson(
        response,
        await handle('load', context, request, (formRequest) =>
          getFormDefinition(deps, formRequest)
        )
      )
  );

  router.post(
    {
      path: WORKFLOW_FORM_API_PATH,
      security: FORM_SECURITY,
      options: {
        access: 'internal',
        excludeFromOAS: true,
        body: { maxBytes: FORM_BODY_MAX_BYTES, accepts: ['application/json'] },
      },
      validate: {
        params: formParamsSchema,
        // The form inputs check each value. This only bounds the field names.
        body: schema.recordOf(
          schema.string({ maxLength: FORM_FIELD_NAME_MAX_LENGTH }),
          schema.any()
        ),
      },
    },
    async (context, request, response) =>
      respondJson(
        response,
        await handle('submit', context, request, (formRequest) =>
          submitForm(deps, formRequest, request.body)
        )
      )
  );

  // The visitor uploads each file when they pick it. The file service enforces the size limit.
  router.post(
    {
      path: WORKFLOW_FORM_FILES_API_PATH,
      security: FORM_SECURITY,
      options: {
        access: 'internal',
        excludeFromOAS: true,
        body: {
          output: 'stream',
          parse: false,
          accepts: ['application/octet-stream'],
          maxBytes: WORKFLOW_FORM_FILE_MAX_BYTES + 1024,
        },
      },
      validate: {
        params: formParamsSchema,
        body: schema.stream(),
      },
    },
    async (context, request, response) => {
      const abort$ = new ReplaySubject();
      const subscription = request.events.aborted$.subscribe(abort$);
      try {
        return respondJson(
          response,
          await handle('upload', context, request, (formRequest) =>
            uploadFormFile(deps, formRequest, {
              name: toFileName(readHeader(request, WORKFLOW_FORM_FILE_NAME_HEADER)),
              mimeType: toMimeType(readHeader(request, WORKFLOW_FORM_FILE_TYPE_HEADER)),
              content: request.body as Readable,
              abort$,
            })
          )
        );
      } finally {
        subscription.unsubscribe();
      }
    }
  );
}

const FILE_NAME_MAX_LENGTH = 255;
const MIME_TYPE_PATTERN = /^[\w.+-]+\/[\w.+-]+$/;

const readHeader = (request: KibanaRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

/** The file name the visitor sent, without a path, bounded. */
const toFileName = (header: string | undefined): string => {
  let name = 'file';
  try {
    name = header ? decodeURIComponent(header) : name;
  } catch {
    // A malformed header keeps the default name.
  }
  const base = name.split(/[\\/]/).pop()?.trim() ?? '';
  return (base || 'file').slice(0, FILE_NAME_MAX_LENGTH);
};

const toMimeType = (header: string | undefined): string =>
  header && header.length <= 255 && MIME_TYPE_PATTERN.test(header)
    ? header.toLowerCase()
    : 'application/octet-stream';
