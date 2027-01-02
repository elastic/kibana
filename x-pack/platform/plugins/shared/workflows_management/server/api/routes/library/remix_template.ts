/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  MAX_WORKFLOW_YAML_LENGTH,
  workflowAccessControlSchema,
  WORKFLOWS_LIBRARY_ENABLED_SETTING_ID,
} from '@kbn/workflows';
import { lazySchema, z } from '@kbn/zod/v4';

import { mapLibraryError } from './error_mapper';
import {
  type LibraryService,
  resolveTemplateOrigin,
  type TemplateInstallDetails,
} from '../../../library';
import type { RouteDependencies } from '../types';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { WORKFLOW_CREATE_SECURITY } from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

const paramsSchema = schema.object({
  slug: schema.string({ maxLength: 256 }),
});

const bodySchema = lazySchema(() =>
  z.strictObject({
    /** Workflow YAML saved from the editor after "Remix with AI" seeded it with the rendered template. */
    yaml: z.string().max(MAX_WORKFLOW_YAML_LENGTH),
    access_control: workflowAccessControlSchema.optional(),
    /** Version of the template the remix started from. */
    version: z.string().max(256).optional(),
  })
);

export function registerRemixTemplateRoute(
  { router, api, audit, logger }: RouteDependencies,
  libraryService: LibraryService
) {
  router.versioned
    .post({
      path: '/internal/workflows/library/templates/{slug}/remix',
      access: 'internal',
      security: WORKFLOW_CREATE_SECURITY,
      summary: 'Save a workflow remixed from a Workflow Template library template',
      description:
        'Creates a workflow from YAML edited after "Remix with AI" and records the template it started from.',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: { request: { params: paramsSchema, body: bodySchema } },
      },
      withAvailabilityCheck(async (context, request, response) => {
        // The slug from the URL reaches telemetry only once resolved against the catalog.
        const installDetails: TemplateInstallDetails = { origin: 'remix' };
        try {
          const { uiSettings } = await context.core;
          const libraryEnabled = await uiSettings.globalClient.get<boolean>(
            WORKFLOWS_LIBRARY_ENABLED_SETTING_ID
          );
          // Saving the user's workflow must not depend on the library: with
          // the library off, it is created without a template origin.
          const templateOrigin = libraryEnabled
            ? await resolveTemplateOrigin({
                libraryService,
                logger,
                slug: request.params.slug,
                version: request.body.version,
                origin: 'remix',
              })
            : undefined;
          installDetails.storedOrigin = templateOrigin;

          // Same create path as POST /api/workflows/workflow, so schema
          // validation, space scoping, and authz apply identically.
          const spaceId = request.spaceId;
          let createdWorkflow;
          try {
            createdWorkflow = await api.createWorkflow(
              { yaml: request.body.yaml, access_control: request.body.access_control },
              spaceId,
              request,
              {
                templateOrigin,
              }
            );
          } catch (error) {
            audit.logWorkflowCreateFailed(request, error);
            throw error;
          }
          audit.logWorkflowCreated(request, { id: createdWorkflow.id });
          libraryService.telemetry.reportTemplateInstalled(installDetails, createdWorkflow);

          return response.ok({ body: createdWorkflow });
        } catch (error) {
          libraryService.telemetry.reportTemplateInstallFailed(installDetails, error);
          return mapLibraryError(response, error);
        }
      })
    );
}
