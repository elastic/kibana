/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import { workflowAccessControlSchema, WorkflowsManagementApiActions } from '@kbn/workflows';
import type { RouteDependencies } from '../types';
import { handleRouteError } from '../utils/route_error_handlers';
import {
  assertCanReadManagedWorkflow,
  hasWorkflowReadPrivilege,
  WORKFLOW_CREATE_SECURITY,
  WORKFLOW_READ_WITH_MANAGED_SECURITY,
  WORKFLOW_UPDATE_SECURITY,
} from '../utils/route_security';
import { idParamSchema } from '../utils/schemas';
import { withAvailabilityCheck } from '../utils/with_availability_check';

const suggestionBody = schema.object({
  name: schema.string({ maxLength: 1024 }),
  size: schema.number({ min: 1, max: 100, defaultValue: 20 }),
  dataPath: schema.maybe(schema.string({ maxLength: 1024 })),
});

export const registerWorkflowAccessControlRoutes = ({
  router,
  api,
  config,
  workflowsService,
  audit,
}: RouteDependencies): void => {
  router.put(
    {
      path: '/internal/workflows/{id}/access_control',
      security: WORKFLOW_UPDATE_SECURITY,
      validate: { params: idParamSchema, body: workflowAccessControlSchema },
    },
    withAvailabilityCheck(async (context, request, response) => {
      try {
        const result = await api.updateAccessControl(
          request.params.id,
          request.spaceId,
          request.body,
          request
        );
        audit.logWorkflowUpdated(request, { id: request.params.id });
        return response.ok({ body: result });
      } catch (error) {
        audit.logWorkflowUpdated(request, { id: request.params.id, error });
        return handleRouteError(response, error);
      }
    })
  );

  router.get(
    {
      path: '/internal/workflows/{id}/access_control/_profiles',
      security: WORKFLOW_READ_WITH_MANAGED_SECURITY,
      validate: { params: idParamSchema },
    },
    withAvailabilityCheck(async (context, request, response) => {
      try {
        if (!hasWorkflowReadPrivilege(request)) {
          return response.forbidden();
        }
        // `getWorkflow` only exposes the owner and entries to callers who can manage the workflow.
        const workflow = await api.getWorkflow(request.params.id, request.spaceId, request);
        if (!workflow) {
          return response.notFound({ body: { message: 'Workflow not found' } });
        }
        assertCanReadManagedWorkflow(request, workflow);
        // Only private ACLs validate that each entry holds the Workflows privileges in this space.
        // Public ACLs store any uid they are given, so resolving them would be an arbitrary lookup.
        const entries =
          workflow.access_control?.access_mode === 'private' ? workflow.access_control.entries : [];
        const uids = new Set(
          [workflow.owner_id, ...entries.map(({ id }) => id)].filter((id): id is string =>
            Boolean(id)
          )
        );
        if (uids.size === 0) return response.ok({ body: [] });
        const { userProfile } = await workflowsService.getCoreStart();
        const profiles = await userProfile.bulkGet({ uids, dataPath: 'avatar' });
        return response.ok({ body: profiles });
      } catch (error) {
        return handleRouteError(response, error);
      }
    })
  );

  const suggestProfiles = async (spaceId: string, body: TypeOf<typeof suggestionBody>) => {
    const { security } = await workflowsService.getPluginsStart();
    if (!security) return [];
    const { userProfile } = await workflowsService.getCoreStart();
    return userProfile.suggest({
      ...body,
      requiredPrivileges: {
        spaceId,
        privileges: {
          kibana: [security.authz.actions.api.get(WorkflowsManagementApiActions.read)],
        },
      },
    });
  };

  if (config.runAsModes.enabled) {
    router.post(
      {
        path: '/internal/workflows/_suggest_user_profiles',
        security: WORKFLOW_CREATE_SECURITY,
        validate: { body: suggestionBody },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          return response.ok({ body: await suggestProfiles(request.spaceId, request.body) });
        } catch (error) {
          return handleRouteError(response, error);
        }
      })
    );
  }

  router.post(
    {
      path: '/internal/workflows/{id}/_suggest_user_profiles',
      security: WORKFLOW_UPDATE_SECURITY,
      validate: { params: idParamSchema, body: suggestionBody },
    },
    withAvailabilityCheck(async (context, request, response) => {
      try {
        await api.assertWorkflowAccess(request.params.id, request.spaceId, 'manage', request, {
          auditOverride: false,
        });
        return response.ok({ body: await suggestProfiles(request.spaceId, request.body) });
      } catch (error) {
        return handleRouteError(response, error);
      }
    })
  );
};
