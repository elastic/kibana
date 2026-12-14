/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { boundedString, z, lazySchema } from '@kbn/zod/v4';
import type { IKibanaResponse } from '@kbn/core-http-server';
import type { KibanaResponseFactory } from '@kbn/core/server';
import { API_VERSIONS, ENTITY_STORE_ROUTES, getErrorMessage } from '../../../../common';
import { ENTITY_ANALYTICS_KIBANA_FEATURE_PRIVILEGES } from '../../constants';
import type { EntityStorePluginRouter, EntityStoreRequestHandlerContext } from '../../../types';
import { wrapMiddlewares } from '../../middleware';
import { buildStrictRouteValidationWithZod } from '../utils/build_strict_route_validation';
import { installRelationshipWorkflows } from '../../../workflow/managed/install_relationship_workflows';
import {
  getMaintainersRoleName,
  SERVICE_ACCOUNT_ID_MAX_LENGTH,
} from '../../../workflow/managed/maintainers_service_account';

const bodySchema = lazySchema(() =>
  z.object({
    service_account_id: boundedString({ minLength: 1, maxLength: SERVICE_ACCOUNT_ID_MAX_LENGTH }),
  })
);

type InstallRelationshipWorkflowsBody = z.infer<typeof bodySchema>;

/** Keeps the status of a Workflows error: a 403 or a 409 is not fixed by calling again. */
const getInstallErrorStatusCode = (error: unknown): number => {
  if (Boom.isBoom(error)) {
    return error.output.statusCode;
  }
  if (
    error instanceof Error &&
    'statusCode' in error &&
    typeof error.statusCode === 'number' &&
    error.statusCode >= 400
  ) {
    return error.statusCode;
  }
  return 500;
};

/** Installs the entity relationship workflows in the space of the request, bound to an account. */
export const handleInstallRelationshipWorkflows = async (
  ctx: EntityStoreRequestHandlerContext,
  { service_account_id: serviceAccountId }: InstallRelationshipWorkflowsBody,
  res: KibanaResponseFactory
): Promise<IKibanaResponse> => {
  const {
    core,
    logger,
    namespace,
    isServerless,
    areServiceAccountsEnabled,
    getWorkflowsClient,
    getManagedWorkflowsClient,
  } = await ctx.entityStore;

  if (!areServiceAccountsEnabled()) {
    return res.badRequest({
      body: {
        message:
          'Service accounts are disabled. Set xpack.security.serviceAccounts.enabled to run the entity relationship workflows as a service account.',
      },
    });
  }

  try {
    const esClient = core.elasticsearch.client.asCurrentUser;

    // Binding a workflow to an account needs `manage_security`, a cluster privilege that route
    // privileges cannot express. Workflows enforces it too; checking first names what is missing.
    const { has_all_requested: canManageSecurity } = await esClient.security.hasPrivileges({
      cluster: ['manage_security'],
    });
    if (!canManageSecurity) {
      return res.forbidden({
        body: {
          message:
            'Installing the entity relationship workflows requires the manage_security cluster privilege, because it binds them to a service account.',
        },
      });
    }

    // An account that holds a role that does not exist has no privileges, so every run would be
    // refused. Looked up with the query API: `getRole` answers 404 for the predefined roles of
    // Serverless.
    const roleName = getMaintainersRoleName({ isServerless });
    const { total } = await esClient.security.queryRole({
      query: { term: { name: roleName } },
      size: 1,
    });
    if (total === 0) {
      return res.badRequest({
        body: {
          message: `The role [${roleName}] of the entity maintainers service account does not exist. The Entity Store does not create it.`,
        },
      });
    }

    const workflows = await installRelationshipWorkflows({
      workflowsClient: await getWorkflowsClient(),
      managedWorkflowsClient: await getManagedWorkflowsClient(),
      spaceId: namespace,
      serviceAccountId,
    });
    return res.ok({ body: { workflows } });
  } catch (error) {
    const message = getErrorMessage(error);
    logger.error(`Failed to install the entity relationship workflows: ${message}`);
    return res.customError({ statusCode: getInstallErrorStatusCode(error), body: { message } });
  }
};

export function registerInstallRelationshipWorkflows(router: EntityStorePluginRouter) {
  router.versioned
    .post({
      path: ENTITY_STORE_ROUTES.internal.RELATIONSHIP_WORKFLOWS_INSTALL,
      access: 'internal',
      summary: 'Install entity relationship workflows',
      description:
        'Install the managed workflows that maintain entity relationships in the current space, bound to the entity maintainers service account whose id is given. Requires the manage_security cluster privilege and an existing role for the account. The workflows are installed switched off: a user with manage_security switches them on in Workflows, and they then run as the service account.',
      security: {
        authz: { requiredPrivileges: ENTITY_ANALYTICS_KIBANA_FEATURE_PRIVILEGES },
      },
      enableQueryVersion: true,
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v2,
        validate: {
          request: {
            body: buildStrictRouteValidationWithZod(bodySchema),
          },
        },
      },
      wrapMiddlewares(async (ctx, req, res): Promise<IKibanaResponse> =>
        handleInstallRelationshipWorkflows(ctx, req.body, res)
      )
    );
}
