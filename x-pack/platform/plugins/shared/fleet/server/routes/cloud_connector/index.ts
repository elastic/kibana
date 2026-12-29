/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';

import type { FleetAuthzRouter } from '../../services/security';

import { API_VERSIONS, CLOUD_CONNECTOR_API_ROUTES } from '../../../common/constants';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';

import { genericErrorResponse, notFoundResponse } from '../schema/errors';
import {
  CreateCloudConnectorRequestSchema,
  CreateCloudConnectorResponseSchema,
  GetCloudConnectorsRequestSchema,
  GetCloudConnectorsResponseSchema,
  GetCloudConnectorRequestSchema,
  GetCloudConnectorResponseSchema,
  UpdateCloudConnectorRequestSchema,
  UpdateCloudConnectorResponseSchema,
  DeleteCloudConnectorRequestSchema,
  DeleteCloudConnectorResponseSchema,
  GetCloudConnectorUsageRequestSchema,
  GetCloudConnectorUsageResponseSchema,
  VerifyCloudConnectorIacKeyRequestSchema,
  VerifyCloudConnectorIacKeyResponseSchema,
} from '../../types/rest_spec/cloud_connector';

import {
  createCloudConnectorHandler,
  getCloudConnectorsHandler,
  getCloudConnectorHandler,
  updateCloudConnectorHandler,
  deleteCloudConnectorHandler,
  getCloudConnectorUsageHandler,
  verifyCloudConnectorIacKeyHandler,
} from './handlers';

export const registerRoutes = (router: FleetAuthzRouter) => {
  // POST /api/fleet/cloud_connectors
  router.versioned
    .post({
      path: CLOUD_CONNECTOR_API_ROUTES.CREATE_PATTERN,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
                FLEET_API_PRIVILEGES.INTEGRATIONS.ALL,
              ],
            },
          ],
        },
      },
      summary: 'Create cloud connector',
      description: 'Create a new Fleet cloud connector.',
      options: {
        tags: ['oas-tag:Fleet cloud connectors'],
        availability: {
          since: '9.2.0',
          stability: 'stable',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_cloud_connector.yaml'),
        },
        validate: {
          request: CreateCloudConnectorRequestSchema,
          response: {
            200: {
              body: () => CreateCloudConnectorResponseSchema,
              description: 'OK: A successful request.',
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
          },
        },
      },
      createCloudConnectorHandler
    );

  // GET /api/fleet/cloud_connectors
  router.versioned
    .get({
      path: CLOUD_CONNECTOR_API_ROUTES.LIST_PATTERN,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.INTEGRATIONS.READ,
              ],
            },
          ],
        },
      },
      summary: 'Get cloud connectors',
      description: 'List all Fleet cloud connectors.',
      options: {
        tags: ['oas-tag:Fleet cloud connectors'],
        availability: {
          since: '9.2.0',
          stability: 'stable',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_cloud_connectors.yaml'),
        },
        validate: {
          request: GetCloudConnectorsRequestSchema,
          response: {
            200: {
              body: () => GetCloudConnectorsResponseSchema,
              description: 'OK: A successful request.',
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
          },
        },
      },
      getCloudConnectorsHandler
    );

  // GET /api/fleet/cloud_connectors/{cloudConnectorId}
  router.versioned
    .get({
      path: CLOUD_CONNECTOR_API_ROUTES.INFO_PATTERN,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.INTEGRATIONS.READ,
              ],
            },
          ],
        },
      },
      summary: 'Get cloud connector',
      description: 'Get a cloud connector by ID.',
      options: {
        tags: ['oas-tag:Fleet cloud connectors'],
        availability: {
          since: '9.2.0',
          stability: 'stable',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_cloud_connector.yaml'),
        },
        validate: {
          request: GetCloudConnectorRequestSchema,
          response: {
            200: {
              body: () => GetCloudConnectorResponseSchema,
              description: 'OK: A successful request.',
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
            404: {
              body: notFoundResponse,
              description: 'The cloud connector was not found.',
            },
          },
        },
      },
      getCloudConnectorHandler
    );

  // PUT /api/fleet/cloud_connectors/{cloudConnectorId}
  router.versioned
    .put({
      path: CLOUD_CONNECTOR_API_ROUTES.UPDATE_PATTERN,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
                FLEET_API_PRIVILEGES.INTEGRATIONS.ALL,
              ],
            },
          ],
        },
      },
      summary: 'Update cloud connector',
      description: 'Update a cloud connector by ID.',
      options: {
        tags: ['oas-tag:Fleet cloud connectors'],
        availability: {
          since: '9.2.0',
          stability: 'stable',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/put_cloud_connector.yaml'),
        },
        validate: {
          request: UpdateCloudConnectorRequestSchema,
          response: {
            200: {
              body: () => UpdateCloudConnectorResponseSchema,
              description: 'OK: A successful request.',
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
            404: {
              body: notFoundResponse,
              description: 'The cloud connector was not found.',
            },
          },
        },
      },
      updateCloudConnectorHandler
    );

  // DELETE /api/fleet/cloud_connectors/{cloudConnectorId}
  router.versioned
    .delete({
      path: CLOUD_CONNECTOR_API_ROUTES.DELETE_PATTERN,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
                FLEET_API_PRIVILEGES.INTEGRATIONS.ALL,
              ],
            },
          ],
        },
      },
      summary: 'Delete cloud connector (supports force deletion)',
      description:
        'Delete a cloud connector by ID. Use the `force` query parameter to delete even if package policies are still using it.',
      options: {
        tags: ['oas-tag:Fleet cloud connectors'],
        availability: {
          since: '9.2.0',
          stability: 'stable',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/delete_cloud_connector.yaml'),
        },
        validate: {
          request: DeleteCloudConnectorRequestSchema,
          response: {
            200: {
              body: () => DeleteCloudConnectorResponseSchema,
              description: 'OK: A successful request.',
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
            404: {
              body: notFoundResponse,
              description: 'The cloud connector was not found.',
            },
          },
        },
      },
      deleteCloudConnectorHandler
    );

  // GET /api/fleet/cloud_connectors/{cloudConnectorId}/usage
  router.versioned
    .get({
      path: CLOUD_CONNECTOR_API_ROUTES.USAGE_PATTERN,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.INTEGRATIONS.READ,
              ],
            },
          ],
        },
      },
      summary: 'Get cloud connector usage (package policies using the connector)',
      description: 'Get a list of package policies that are using a given cloud connector.',
      options: {
        tags: ['oas-tag:Fleet cloud connectors'],
        availability: {
          since: '9.2.0',
          stability: 'stable',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => ({
            responses: {
              '200': {
                content: {
                  'application/json': {
                    examples: {
                      getCloudConnectorUsageResponseExample: {
                        description:
                          'Example response showing package policies using the cloud connector',
                        value: {
                          items: [
                            {
                              id: 'package-policy-1',
                              name: 'CSPM AWS Policy',
                              package: {
                                name: 'cloud_security_posture',
                                title: 'Cloud Security Posture Management',
                                version: '3.1.1',
                              },
                              policy_ids: ['policy-id-123', 'policy-id-456'],
                              created_at: '2025-01-16T09:00:00.000Z',
                              updated_at: '2025-01-16T09:00:00.000Z',
                            },
                          ],
                          total: 2,
                          page: 1,
                          perPage: 20,
                        },
                      },
                    },
                  },
                },
              },
              '400': {
                content: {
                  'application/json': {
                    examples: {
                      genericErrorResponseExample: {
                        description: 'Example of a generic error response',
                        value: {
                          statusCode: 400,
                          error: 'Bad Request',
                          message: 'Cloud connector not found',
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
        validate: {
          request: GetCloudConnectorUsageRequestSchema,
          response: {
            200: {
              body: () => GetCloudConnectorUsageResponseSchema,
              description: 'OK: A successful request.',
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
            404: {
              body: notFoundResponse,
              description: 'The cloud connector was not found.',
            },
          },
        },
      },
      getCloudConnectorUsageHandler
    );

  // POST /internal/fleet/cloud_connectors/{cloudConnectorId}/verify_iac_key
  router.versioned
    .post({
      path: CLOUD_CONNECTOR_API_ROUTES.VERIFY_IAC_KEY_PATTERN,
      access: 'internal',
      security: {
        authz: {
          // Loads the connector + its policies and proxies a comparison render. Called without
          // added integrations it also stores the upgrade status it just derived, so it needs the
          // same privileges as updating the connector (PUT above), not READ. Consequence: a
          // read-only user gets 403 on the flyout's compare:false read as well; the flyout
          // tolerates that (no integration set → no Redeploy/Launch, the callout still follows the
          // stored status).
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
                FLEET_API_PRIVILEGES.INTEGRATIONS.ALL,
              ],
            },
          ],
        },
      },
      summary: 'Verify a cloud connector IaC template key',
      description:
        'Compares the stored IaC template key with the key the IaC Provisioner would produce for the connector integrations (plus an optional new integration).',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: VerifyCloudConnectorIacKeyRequestSchema,
          response: {
            200: {
              body: () => VerifyCloudConnectorIacKeyResponseSchema,
              description: 'OK: A successful request.',
            },
            404: {
              body: genericErrorResponse,
              description: 'Cloud connector not found.',
            },
            500: {
              body: genericErrorResponse,
              description: 'Unexpected error while verifying the key.',
            },
          },
        },
      },
      verifyCloudConnectorIacKeyHandler
    );
};
