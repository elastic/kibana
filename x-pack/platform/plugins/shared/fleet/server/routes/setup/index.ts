/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import path from 'path';

import { schema } from '@kbn/config-schema';

import type { FleetAuthzRouter } from '../../services/security';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import { AGENTS_SETUP_API_ROUTES, SETUP_API_ROUTE } from '../../constants';
import { API_VERSIONS } from '../../../common/constants';

import type { FleetConfigType } from '../../../common/types';

import { genericErrorResponse, internalErrorResponse } from '../schema/errors';

import { getFleetStatusHandler, fleetSetupHandler } from './handlers';

export const FleetSetupResponseSchema = schema.object(
  {
    isInitialized: schema.boolean(),
    nonFatalErrors: schema.arrayOf(
      schema.object({
        name: schema.string(),
        message: schema.string(),
      }),
      { maxSize: 10000 }
    ),
  },
  {
    meta: {
      description:
        "A summary of the result of Fleet's `setup` lifecycle. If `isInitialized` is true, Fleet is ready to accept agent enrollment. `nonFatalErrors` may include useful insight into non-blocking issues with Fleet setup.",
    },
  }
);

export const registerFleetSetupRoute = (router: FleetAuthzRouter) => {
  router.versioned
    .post({
      path: SETUP_API_ROUTE,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENTS.READ,
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.SETTINGS.READ,
                FLEET_API_PRIVILEGES.SETUP,
              ],
            },
          ],
        },
      },
      summary: `Initiate Fleet setup`,
      description:
        'Initialize Fleet and create the necessary Elasticsearch resources for Fleet to operate. Safe to call multiple times (idempotent). Returns the initialization status and any non-fatal errors encountered during setup.',
      options: {
        tags: ['oas-tag:Fleet internals'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_fleet_setup.yaml'),
        },
        validate: {
          request: {},
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => FleetSetupResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
            500: {
              description: 'An internal server error occurred.',
              body: internalErrorResponse,
            },
          },
        },
      },
      fleetSetupHandler
    );
};

export const GetAgentsSetupResponseSchema = schema.object(
  {
    isReady: schema.boolean(),
    setup: schema.maybe(
      schema.object(
        {
          status: schema.oneOf([
            schema.literal('in_progress'),
            schema.literal('completed'),
            schema.literal('failed'),
          ]),
          non_fatal_errors: schema.arrayOf(
            schema.object({
              name: schema.string(),
              message: schema.string(),
            }),
            { maxSize: 10000 }
          ),
        },
        {
          meta: {
            availability: { stability: 'stable', since: '9.7.0' },
            description:
              "The result of the last Fleet setup run that finished on the Kibana instance that served the request. Each Kibana instance keeps its own result. `in_progress` means that no setup run has finished since Kibana started. A `completed` run can still have errors that didn't stop it, listed in `non_fatal_errors`.",
          },
        }
      )
    ),
    missing_requirements: schema.arrayOf(
      schema.oneOf([
        schema.literal('security_required'),
        schema.literal('tls_required'),
        schema.literal('api_keys'),
        schema.literal('fleet_admin_user'),
        schema.literal('fleet_server'),
      ]),
      { maxSize: 5 }
    ),
    missing_optional_features: schema.arrayOf(
      schema.oneOf([schema.literal('encrypted_saved_object_encryption_key_required')]),
      { maxSize: 1 }
    ),
    package_verification_key_id: schema.maybe(schema.string()),
    is_space_awareness_enabled: schema.maybe(schema.boolean()),
    is_secrets_storage_enabled: schema.maybe(schema.boolean()),
    is_ssl_secrets_storage_enabled: schema.maybe(schema.boolean()),
    is_action_secrets_storage_enabled: schema.maybe(schema.boolean()),
    is_fips_enabled: schema.maybe(schema.boolean()),
  },
  {
    meta: {
      description:
        'A summary of the agent setup status. `isReady` indicates whether the setup is ready. If the setup is not ready, `missing_requirements` lists which requirements are missing.',
    },
  }
);

// That route is used by agent to setup Fleet
export const registerCreateFleetSetupRoute = (router: FleetAuthzRouter) => {
  router.versioned
    .post({
      path: AGENTS_SETUP_API_ROUTES.CREATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENTS.READ,
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.SETTINGS.READ,
                FLEET_API_PRIVILEGES.SETUP,
              ],
            },
          ],
        },
      },
      summary: `Initiate Fleet setup`,
      description:
        'Initialize Fleet. This endpoint is used by Elastic Agents to trigger Fleet setup. Safe to call multiple times; subsequent calls are idempotent.',
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_agents_setup.yaml'),
        },
        validate: {
          request: {},
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => FleetSetupResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      fleetSetupHandler
    );
};

export const registerGetFleetStatusRoute = (router: FleetAuthzRouter) => {
  router.versioned
    .get({
      path: AGENTS_SETUP_API_ROUTES.INFO_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENTS.READ,
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.SETTINGS.READ,
                FLEET_API_PRIVILEGES.SETUP,
              ],
            },
          ],
        },
      },
      summary: `Get agent setup info`,
      description:
        'Get the current Fleet setup status, including whether Fleet is ready to enroll agents and which requirements or optional features are missing.',
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agents_setup.yaml'),
        },
        validate: {
          request: {},
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentsSetupResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getFleetStatusHandler
    );
};

export const registerRoutes = (router: FleetAuthzRouter, config: FleetConfigType) => {
  // Ingest manager setup
  registerFleetSetupRoute(router);

  if (!config.agents.enabled) {
    return;
  }

  // Get Fleet setup
  registerGetFleetStatusRoute(router);

  // Create Fleet setup
  registerCreateFleetSetupRoute(router);
};
