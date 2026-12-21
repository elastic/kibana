/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import path from 'path';

import { schema } from '@kbn/config-schema';

import type { FleetAuthzRouter } from '../../services/security';
import { getRouteRequiredAuthz } from '../../services/security';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import type { FleetAuthz } from '../../../common';
import { API_VERSIONS } from '../../../common/constants';
import { PACKAGE_POLICY_API_ROUTES } from '../../constants';
import {
  BulkGetPackagePoliciesRequestSchema,
  BulkGetPackagePoliciesResponseBodySchema,
  CreatePackagePolicyRequestSchema,
  CreatePackagePolicyResponseSchema,
  DeleteOnePackagePolicyRequestSchema,
  DeleteOnePackagePolicyResponseSchema,
  DeletePackagePoliciesRequestSchema,
  DeletePackagePoliciesResponseBodySchema,
  DryRunPackagePoliciesRequestSchema,
  DryRunPackagePoliciesResponseBodySchema,
  GetOnePackagePolicyRequestSchema,
  GetPackagePoliciesRequestSchema,
  OrphanedPackagePoliciesResponseSchema,
  PackagePolicyResponseSchema,
  UpdatePackagePolicyRequestSchema,
  UpgradePackagePoliciesRequestSchema,
  UpgradePackagePoliciesResponseBodySchema,
} from '../../types';
import { calculateRouteAuthz } from '../../services/security/security';

import { genericErrorResponse, notFoundResponse } from '../schema/errors';

import { ListResponseSchema } from '../schema/utils';

import {
  bulkGetPackagePoliciesHandler,
  createPackagePolicyHandler,
  deleteOnePackagePolicyHandler,
  deletePackagePolicyHandler,
  dryRunUpgradePackagePolicyHandler,
  getOnePackagePolicyHandler,
  getOrphanedPackagePolicies,
  getPackagePoliciesHandler,
  updatePackagePolicyHandler,
  upgradePackagePolicyHandler,
} from './handlers';

export const registerRoutes = (router: FleetAuthzRouter) => {
  // List
  router.versioned
    // @ts-ignore https://github.com/elastic/kibana/issues/203170
    .get({
      path: PACKAGE_POLICY_API_ROUTES.LIST_PATTERN,
      spaceIsolated: false,
      // TODO move to kibana authz https://github.com/elastic/kibana/issues/203170
      fleetAuthz: (fleetAuthz: FleetAuthz): boolean =>
        calculateRouteAuthz(
          fleetAuthz,
          getRouteRequiredAuthz('get', PACKAGE_POLICY_API_ROUTES.LIST_PATTERN)
        ).granted,
      summary: 'Get package policies',
      description: 'List all package policies.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_package_policies.yaml'),
        },
        validate: {
          request: GetPackagePoliciesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => ListResponseSchema(PackagePolicyResponseSchema),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getPackagePoliciesHandler
    );

  // Get bulk
  router.versioned
    // @ts-ignore https://github.com/elastic/kibana/issues/203170
    .post({
      path: PACKAGE_POLICY_API_ROUTES.BULK_GET_PATTERN,
      spaceIsolated: false,
      // TODO move to kibana authz https://github.com/elastic/kibana/issues/203170
      fleetAuthz: (fleetAuthz: FleetAuthz): boolean =>
        calculateRouteAuthz(
          fleetAuthz,
          getRouteRequiredAuthz('post', PACKAGE_POLICY_API_ROUTES.BULK_GET_PATTERN)
        ).granted,
      summary: 'Bulk get package policies',
      description: 'Get multiple package policies by ID.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_bulk_get_package_policies.yaml'),
        },
        validate: {
          request: BulkGetPackagePoliciesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => BulkGetPackagePoliciesResponseBodySchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
            404: {
              description: 'Not found.',
              body: notFoundResponse,
            },
          },
        },
      },
      bulkGetPackagePoliciesHandler
    );

  // Get one
  router.versioned
    // @ts-ignore https://github.com/elastic/kibana/issues/203170
    .get({
      path: PACKAGE_POLICY_API_ROUTES.INFO_PATTERN,
      spaceIsolated: false,
      // TODO move to kibana authz https://github.com/elastic/kibana/issues/203170
      fleetAuthz: (fleetAuthz: FleetAuthz): boolean =>
        calculateRouteAuthz(
          fleetAuthz,
          getRouteRequiredAuthz('get', PACKAGE_POLICY_API_ROUTES.INFO_PATTERN)
        ).granted,
      summary: 'Get a package policy',
      description: 'Get a package policy by ID.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_package_policy.yaml'),
        },
        validate: {
          request: GetOnePackagePolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () =>
                schema.object({
                  item: PackagePolicyResponseSchema,
                }),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
            404: {
              description: 'Not found.',
              body: notFoundResponse,
            },
          },
        },
      },
      getOnePackagePolicyHandler
    );

  router.versioned
    // @ts-ignore https://github.com/elastic/kibana/issues/203170
    .get({
      path: PACKAGE_POLICY_API_ROUTES.ORPHANED_INTEGRATION_POLICIES,
      fleetAuthz: {
        integrations: { readIntegrationPolicies: true },
      },
      summary: 'Get orphaned package policies',
      description: 'Get package policies that are not assigned to any agent policy.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/get_orphaned_package_policies.yaml'),
        },
        validate: {
          request: {},
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => OrphanedPackagePoliciesResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getOrphanedPackagePolicies
    );

  // Create
  router.versioned
    // @ts-ignore Authz check moved to service here: https://github.com/elastic/kibana/pull/140458
    .post({
      path: PACKAGE_POLICY_API_ROUTES.CREATE_PATTERN,
      spaceIsolated: false,
      summary: 'Create a package policy',
      description: 'Create a new package policy and assign it to an agent policy.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_package_policy.yaml'),
        },
        validate: {
          request: CreatePackagePolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => CreatePackagePolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
            409: {
              description: 'A conflict occurred.',
              body: genericErrorResponse,
            },
          },
        },
      },
      createPackagePolicyHandler
    );

  // Update
  router.versioned
    // @ts-ignore https://github.com/elastic/kibana/issues/203170
    .put({
      path: PACKAGE_POLICY_API_ROUTES.UPDATE_PATTERN,
      spaceIsolated: false,
      // TODO move to kibana authz https://github.com/elastic/kibana/issues/203170
      fleetAuthz: (fleetAuthz: FleetAuthz): boolean =>
        calculateRouteAuthz(
          fleetAuthz,
          getRouteRequiredAuthz('put', PACKAGE_POLICY_API_ROUTES.UPDATE_PATTERN)
        ).granted,
      summary: 'Update a package policy',
      description: 'Update a package policy by ID.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/put_package_policy.yaml'),
        },
        validate: {
          request: UpdatePackagePolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () =>
                schema.object({
                  item: PackagePolicyResponseSchema,
                }),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
            403: {
              description: 'Forbidden.',
              body: genericErrorResponse,
            },
          },
        },
      },

      updatePackagePolicyHandler
    );

  // Delete (bulk)
  router.versioned
    .post({
      path: PACKAGE_POLICY_API_ROUTES.DELETE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
            FLEET_API_PRIVILEGES.INTEGRATIONS.ALL,
          ],
        },
      },
      summary: 'Bulk delete package policies',
      description: 'Delete multiple package policies by ID.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_delete_package_policies.yaml'),
        },
        validate: {
          request: DeletePackagePoliciesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => DeletePackagePoliciesResponseBodySchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      deletePackagePolicyHandler
    );

  router.versioned
    .delete({
      path: PACKAGE_POLICY_API_ROUTES.INFO_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
            FLEET_API_PRIVILEGES.INTEGRATIONS.ALL,
          ],
        },
      },
      summary: 'Delete a package policy',
      description: 'Delete a package policy by ID.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/delete_package_policy.yaml'),
        },
        validate: {
          request: DeleteOnePackagePolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => DeleteOnePackagePolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      deleteOnePackagePolicyHandler
    );

  // Upgrade
  router.versioned
    .post({
      path: PACKAGE_POLICY_API_ROUTES.UPGRADE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
            FLEET_API_PRIVILEGES.INTEGRATIONS.ALL,
          ],
        },
      },
      summary: 'Upgrade a package policy',
      description:
        "Upgrade a package policy to a newer package version. When some package policies are upgraded and the others are only blocked because some active agents don't satisfy the package's agent version condition, the response is a 200 with a result per package policy: check each item's `success` field. When any other upgrade fails, the response is the first such failure. When none succeeds and every failure is an agent version block, the response is the first block.",
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_upgrade_package_policies.yaml'),
        },
        validate: {
          request: UpgradePackagePoliciesRequestSchema,
          response: {
            200: {
              description:
                "OK: Every package policy was upgraded, or some were and the others were blocked by the agent version condition. Items with `success: false` weren't upgraded, and their `body` explains why.",
              body: () => UpgradePackagePoliciesResponseBodySchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      upgradePackagePolicyHandler
    );

  // Upgrade - DryRun
  router.versioned
    .post({
      path: PACKAGE_POLICY_API_ROUTES.DRYRUN_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
            FLEET_API_PRIVILEGES.INTEGRATIONS.READ,
          ],
        },
      },
      summary: 'Dry run a package policy upgrade',
      description:
        'Preview the changes that would be applied by upgrading a package policy to a newer package version.',
      options: {
        tags: ['oas-tag:Fleet package policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_dryrun_package_policies.yaml'),
        },
        validate: {
          request: DryRunPackagePoliciesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => DryRunPackagePoliciesResponseBodySchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      dryRunUpgradePackagePolicyHandler
    );
};
