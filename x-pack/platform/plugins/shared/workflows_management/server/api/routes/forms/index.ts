/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { IKibanaResponse, KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import type { WorkflowFormSubmitErrorAttributes } from '@kbn/workflows/common/forms';
import { WORKFLOW_FORM_API_PATH, WORKFLOW_FORM_PATH } from '@kbn/workflows/common/forms';
import { getAllConditionalFields } from '@kbn/workflows/spec/lib/conditional_inputs';
import type { FormInputs } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { registerFormManagementRoutes } from './form_management_routes';
import { isLicenseValid } from '../../../availability/is_license_valid';
import {
  FORM_SUBMISSION_COUNTER_TYPES,
  FORM_SUBMITTED_EVENT_TYPE,
  FORM_VIEWED_EVENT_TYPE,
} from '../../../forms/form_events';
import type { FormRequestEvent } from '../../../forms/form_events';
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

// The form page, the visitor's answers, and the form definition must not stay in a cache.
const NO_STORE_HEADERS = { 'cache-control': 'no-store' };

// The license and offering gate of the other workflow routes. A form answers it with the same 404.
const isAvailable = async (context: WorkflowsRequestHandlerContext): Promise<boolean> => {
  const [{ isWorkflowsAvailable }, { license }] = await Promise.all([
    context.workflows,
    context.licensing,
  ]);
  return isWorkflowsAvailable && license.isAvailable && license.isActive && isLicenseValid(license);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The number of fields a form declares: the root fields and the fields of every `if` branch. */
const countFields = (inputs: FormInputs | undefined): number =>
  Object.keys(getAllConditionalFields(inputs)?.properties ?? {}).length;

/** Turns a form result into a JSON response. Every miss gets the same 404 body. */
const respondJson = (response: KibanaResponseFactory, result: FormResult): IKibanaResponse => {
  switch (result.status) {
    case 'definition':
      return response.ok({ body: result.definition, headers: NO_STORE_HEADERS });
    case 'submitted':
      // The visitor gets no execution id: it names a run they cannot see.
      return response.ok({ body: { submitted: true }, headers: NO_STORE_HEADERS });
    case 'invalid': {
      const attributes: WorkflowFormSubmitErrorAttributes = { issues: result.issues };
      return response.badRequest({
        body: { message: FORM_INVALID_INPUT_MESSAGE, attributes },
        headers: NO_STORE_HEADERS,
      });
    }
    case 'rate_limited':
      return response.customError({
        statusCode: 429,
        body: { message: FORM_RATE_LIMITED_MESSAGE },
        headers: { ...NO_STORE_HEADERS, 'retry-after': String(result.retryAfterSeconds) },
      });
    default:
      return response.notFound({
        body: { message: FORM_NOT_FOUND_MESSAGE },
        headers: NO_STORE_HEADERS,
      });
  }
};

/** Registers the form routes. Only with `workflowsManagement.forms.enabled`. */
export function registerFormRoutes(routeDeps: RouteDependencies) {
  const {
    router,
    httpResources,
    workflowsService,
    audit,
    logger,
    config,
    usageCounter,
    analytics,
  } = routeDeps;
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
  };

  /** Runs one telemetry call. A telemetry failure never changes the response of the visitor. */
  const reportSafely = (name: string, report: () => void): void => {
    try {
      report();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`Failed to report ${name}: ${message}`);
    }
  };

  const reportFormEvent = (eventType: string, buildEvent: () => FormRequestEvent): void =>
    reportSafely(`the ${eventType} event`, () =>
      analytics.reportEvent<FormRequestEvent>(eventType, buildEvent())
    );

  /** Resolves one form request, fails closed, and audits it. */
  const handle = async (
    kind: 'view' | 'load' | 'submit',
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
    // The audit record comes first: no telemetry failure can skip it.
    audit.logFormRequest(request, {
      kind,
      ref,
      spaceId,
      outcome: result.outcome,
      reason: result.reason,
      executionId: result.status === 'submitted' ? result.executionId : undefined,
      error,
    });
    // A served shell returned above: its load reports the view, so a visit counts once.
    if (kind !== 'submit') {
      reportFormEvent(FORM_VIEWED_EVENT_TYPE, () => ({
        workflowId: ref?.workflowId,
        outcome: result.outcome,
        fieldCount:
          result.status === 'definition' ? countFields(result.definition.inputs) : undefined,
      }));
      return result;
    }
    const counterType = FORM_SUBMISSION_COUNTER_TYPES[result.outcome];
    if (counterType) {
      reportSafely('the form_submission counter', () =>
        usageCounter?.incrementCounter({ counterName: 'form_submission', counterType })
      );
    }
    reportFormEvent(FORM_SUBMITTED_EVENT_TYPE, () => ({
      workflowId: ref?.workflowId,
      outcome: result.outcome,
      fieldCount: isRecord(request.body) ? Object.keys(request.body).length : undefined,
      invalidFieldCount: result.status === 'invalid' ? result.issues.length : undefined,
    }));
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
        // The form app sets the referrer policy: core replaces the `Referrer-Policy` header.
        return response.renderAnonymousCoreApp({ headers: NO_STORE_HEADERS });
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
}
