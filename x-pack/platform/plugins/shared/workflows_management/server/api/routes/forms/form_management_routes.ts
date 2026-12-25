/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { KibanaResponseFactory } from '@kbn/core/server';
import {
  getWorkflowFormSavedObjectId,
  workflowFormAccessSchema,
} from '../../../forms/form_saved_object';
import { encodeFormLinkId } from '../../../forms/form_secret';
import { WorkflowFormNotFoundError } from '../../../forms/workflow_form_not_found_error';
import { WorkflowFormsUnavailableError } from '../../../forms/workflow_forms_unavailable_error';
import type { RouteDependencies } from '../types';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { handleRouteError } from '../utils/route_error_handlers';
import { WORKFLOW_EXECUTE_SECURITY } from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

const FORM_API_PATH = '/internal/workflows/workflow/{id}/forms/{formId}';

const formParamsSchema = schema.object({
  id: schema.string({ minLength: 1, maxLength: 255 }),
  formId: schema.string({ minLength: 1, maxLength: 64 }),
});

// The request base path carries the server base path and the `/s/{space}` prefix.
const buildFormUrl = (basePath: string, workflowId: string, formId: string, secret: string) =>
  `${basePath}/forms/${encodeFormLinkId({
    formObjectId: getWorkflowFormSavedObjectId({ workflowId, formId }),
    secret,
  })}`;

const NO_STORE = { 'cache-control': 'no-store' } as const;

const handleFormError = (response: KibanaResponseFactory, error: Error) => {
  if (error instanceof WorkflowFormNotFoundError) {
    return response.notFound({ body: { message: error.message } });
  }
  if (error instanceof WorkflowFormsUnavailableError) {
    return response.conflict({ body: { message: error.message } });
  }
  return handleRouteError(response, error);
};

/**
 * Form operations for authors: read the form with its URL and status, publish it, take it
 * offline, and rotate its secret.
 * The forms client checks the form privileges and the workflow ACL, and audits each call.
 */
export function registerFormManagementRoutes({ router, workflowsService }: RouteDependencies) {
  router.versioned
    .get({
      path: FORM_API_PATH,
      access: 'internal',
      security: WORKFLOW_EXECUTE_SECURITY,
      summary: 'Get a workflow form and its URL',
    })
    .addVersion(
      { version: INTERNAL_API_VERSION, validate: { request: { params: formParamsSchema } } },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          const { id: workflowId, formId } = request.params;
          const client = await workflowsService.getFormsClient(request);
          const form = await client.get({ workflowId, formId });
          const [secret, status, publishCheck] = await Promise.all([
            // Without an encryption key there is no secret. The status names that blocker.
            client.getSecret({ workflowId, formId }).catch((error) => {
              if (error instanceof WorkflowFormsUnavailableError) return null;
              throw error;
            }),
            workflowsService.getWorkflowFormStatus(form, request.spaceId),
            client.canPublish(),
          ]);
          const url = secret && buildFormUrl(request.basePath, workflowId, formId, secret);
          return response.ok({
            body: { ...form, url, status, ...publishCheck },
            headers: NO_STORE,
          });
        } catch (error) {
          return handleFormError(response, error);
        }
      })
    );

  router.versioned
    .put({
      path: `${FORM_API_PATH}/access`,
      access: 'internal',
      security: WORKFLOW_EXECUTE_SECURITY,
      summary: 'Set the access level of a workflow form',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: {
          request: {
            params: formParamsSchema,
            body: schema.object({ access: schema.nullable(workflowFormAccessSchema) }),
          },
        },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          const { id: workflowId, formId } = request.params;
          const client = await workflowsService.getFormsClient(request);
          const form = await client.setAccess({ workflowId, formId }, request.body.access);
          return response.ok({ body: form });
        } catch (error) {
          return handleFormError(response, error);
        }
      })
    );

  router.versioned
    .post({
      path: `${FORM_API_PATH}/_rotate`,
      access: 'internal',
      security: WORKFLOW_EXECUTE_SECURITY,
      summary: 'Replace the secret of a workflow form',
      description: 'The old URL stops working at once. Returns the new URL.',
    })
    .addVersion(
      { version: INTERNAL_API_VERSION, validate: { request: { params: formParamsSchema } } },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          const { id: workflowId, formId } = request.params;
          const client = await workflowsService.getFormsClient(request);
          const secret = await client.rotateSecret({ workflowId, formId });
          const url = buildFormUrl(request.basePath, workflowId, formId, secret);
          return response.ok({ body: { url }, headers: NO_STORE });
        } catch (error) {
          return handleFormError(response, error);
        }
      })
    );

  router.versioned
    .put({
      path: `${FORM_API_PATH}/enabled`,
      access: 'internal',
      security: WORKFLOW_EXECUTE_SECURITY,
      summary: 'Take a workflow form offline or bring it back online',
      description: 'The URL stays the same. Taking a form offline needs no service account rights.',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: {
          request: { params: formParamsSchema, body: schema.object({ enabled: schema.boolean() }) },
        },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          const { id: workflowId, formId } = request.params;
          const client = await workflowsService.getFormsClient(request);
          const form = await client.setEnabled({ workflowId, formId }, request.body.enabled);
          return response.ok({ body: form });
        } catch (error) {
          return handleFormError(response, error);
        }
      })
    );
}
