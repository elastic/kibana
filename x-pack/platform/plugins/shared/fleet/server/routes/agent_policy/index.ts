/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import path from 'path';

import { schema } from '@kbn/config-schema';

import type { FleetAuthzRouter } from '../../services/security';

import { API_VERSIONS } from '../../../common/constants';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import { AGENT_POLICY_API_ROUTES } from '../../constants';
import {
  GetAgentPoliciesRequestSchema,
  GetAgentPoliciesPackagePoliciesSummaryRequestSchema,
  GetAgentPoliciesPackagePoliciesSummaryResponseSchema,
  GetOneAgentPolicyRequestSchema,
  CreateAgentPolicyRequestSchema,
  UpdateAgentPolicyRequestSchema,
  CopyAgentPolicyRequestSchema,
  DeleteAgentPolicyRequestSchema,
  GetFullAgentPolicyRequestSchema,
  GetK8sManifestRequestSchema,
  BulkGetAgentPoliciesRequestSchema,
  AgentPolicyResponseSchema,
  BulkGetAgentPoliciesResponseSchema,
  GetAgentPolicyResponseSchema,
  DeleteAgentPolicyResponseSchema,
  GetFullAgentPolicyResponseSchema,
  DownloadFullAgentPolicyResponseSchema,
  GetK8sManifestResponseScheme,
  GetAgentPolicyOutputsRequestSchema,
  GetAgentPolicyOutputsResponseSchema,
  GetListAgentPolicyOutputsResponseSchema,
  GetListAgentPolicyOutputsRequestSchema,
  GetAutoUpgradeAgentsStatusRequestSchema,
  GetAutoUpgradeAgentsStatusResponseSchema,
  CreateAgentAndPackagePolicyRequestSchema,
  RunAgentPolicyRevisionsCleanupTaskRequestSchema,
  RunAgentPolicyRevisionsCleanupTaskResponseSchema,
} from '../../types';

import { K8S_API_ROUTES } from '../../../common/constants';

import { genericErrorResponse } from '../schema/errors';
import { ListResponseSchema } from '../schema/utils';

import {
  getAgentPoliciesHandler,
  getOneAgentPolicyHandler,
  createAgentPolicyHandler,
  updateAgentPolicyHandler,
  copyAgentPolicyHandler,
  deleteAgentPoliciesHandler,
  getFullAgentPolicy,
  downloadFullAgentPolicy,
  downloadK8sManifest,
  getK8sManifest,
  bulkGetAgentPoliciesHandler,
  GetAgentPolicyOutputsHandler,
  GetListAgentPolicyOutputsHandler,
  getAutoUpgradeAgentsStatusHandler,
  createAgentAndPackagePoliciesHandler,
  RunAgentPolicyRevisionsCleanupTaskHandler,
  getAgentPoliciesPackagePoliciesSummaryHandler,
} from './handlers';

export const registerRoutes = (router: FleetAuthzRouter) => {
  // List - Fleet Server needs access to run setup
  router.versioned
    .get({
      path: AGENT_POLICY_API_ROUTES.LIST_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.AGENTS.READ,
                FLEET_API_PRIVILEGES.SETUP,
              ],
            },
          ],
        },
      },
      summary: `Get agent policies`,
      description: `List all agent policies.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent_policies.yaml'),
        },
        validate: {
          request: GetAgentPoliciesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => ListResponseSchema(AgentPolicyResponseSchema),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAgentPoliciesHandler
    );

  // Bulk GET
  router.versioned
    .post({
      path: AGENT_POLICY_API_ROUTES.BULK_GET_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.AGENTS.READ,
                FLEET_API_PRIVILEGES.SETUP,
              ],
            },
          ],
        },
      },
      summary: `Bulk get agent policies`,
      description: `Get multiple agent policies by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_bulk_get_agent_policies.yaml'),
        },
        validate: {
          request: BulkGetAgentPoliciesRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => BulkGetAgentPoliciesResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      bulkGetAgentPoliciesHandler
    );

  // Get one
  router.versioned
    .get({
      path: AGENT_POLICY_API_ROUTES.INFO_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                FLEET_API_PRIVILEGES.AGENTS.READ,
                FLEET_API_PRIVILEGES.SETUP,
              ],
            },
          ],
        },
      },
      summary: `Get an agent policy`,
      description: `Get an agent policy by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent_policy.yaml'),
        },
        validate: {
          request: GetOneAgentPolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentPolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getOneAgentPolicyHandler
    );

  router.versioned
    .get({
      path: AGENT_POLICY_API_ROUTES.AUTO_UPGRADE_AGENTS_STATUS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get auto upgrade agent status`,
      description: `Get the auto-upgrade status for agents assigned to an agent policy.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/get_auto_upgrade_agents_status.yaml'),
        },
        validate: {
          request: GetAutoUpgradeAgentsStatusRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAutoUpgradeAgentsStatusResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAutoUpgradeAgentsStatusHandler
    );

  // Create
  router.versioned
    .post({
      path: AGENT_POLICY_API_ROUTES.CREATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL],
          // Not enforced here: surfaced in `request.authzResult` so the handler can require it only
          // when the body sets a Settings-gated override (outputs/fleet/agent.download).
          extendedPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Create an agent policy`,
      description:
        'Create a new agent policy. Requests that include `outputs`, `fleet`, or `agent.download` overrides also require the Fleet **Settings: All** privilege.',
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_agent_policy.yaml'),
        },
        validate: {
          request: CreateAgentPolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentPolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      createAgentPolicyHandler
    );

  // Create agent + package policies in a single request
  // Used for agentless integrations
  router.versioned
    .post({
      path: AGENT_POLICY_API_ROUTES.CREATE_WITH_PACKAGE_POLICIES,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL],
          // Not enforced here: surfaced in `request.authzResult` so the handler can require it only
          // when the body sets a Settings-gated override (outputs/fleet/agent.download).
          extendedPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Create an agent policy and its package policies in one request`,
      description: `Create a new agent policy together with its package policies in a single request. Used for agentless integrations.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_agent_and_package_policies.yaml'),
        },
        validate: {
          request: CreateAgentAndPackagePolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentPolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      createAgentAndPackagePoliciesHandler
    );

  // Update
  router.versioned
    .put({
      path: AGENT_POLICY_API_ROUTES.UPDATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL],
          // Not enforced here: surfaced in `request.authzResult` so the handler can require it only
          // when the body sets a Settings-gated override (outputs/fleet/agent.download).
          extendedPrivileges: [FLEET_API_PRIVILEGES.SETTINGS.ALL],
        },
      },
      summary: `Update an agent policy`,
      description:
        'Update an agent policy by ID. Requests that include `outputs`, `fleet`, or `agent.download` overrides also require the Fleet **Settings: All** privilege, even if the values are unchanged.',
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/put_agent_policy.yaml'),
        },
        validate: {
          request: UpdateAgentPolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentPolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      updateAgentPolicyHandler
    );

  // Copy
  router.versioned
    .post({
      path: AGENT_POLICY_API_ROUTES.COPY_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL],
        },
      },
      summary: `Copy an agent policy`,
      description: `Copy an agent policy by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_copy_agent_policy.yaml'),
        },
        validate: {
          request: CopyAgentPolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentPolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      copyAgentPolicyHandler
    );

  // Delete
  router.versioned
    .post({
      path: AGENT_POLICY_API_ROUTES.DELETE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL],
        },
      },
      summary: `Delete an agent policy`,
      description: `Delete an agent policy by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_delete_agent_policy.yaml'),
        },
        validate: {
          request: DeleteAgentPolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => DeleteAgentPolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      deleteAgentPoliciesHandler
    );

  // Get one full agent policy
  router.versioned
    .get({
      path: AGENT_POLICY_API_ROUTES.FULL_INFO_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
            FLEET_API_PRIVILEGES.INTEGRATIONS.READ,
          ],
        },
      },
      summary: `Get a full agent policy`,
      description: `Get a full agent policy by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_full_agent_policy.yaml'),
        },
        validate: {
          request: GetFullAgentPolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetFullAgentPolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getFullAgentPolicy
    );

  // Download one full agent policy
  router.versioned
    .get({
      path: AGENT_POLICY_API_ROUTES.FULL_INFO_DOWNLOAD_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [
                {
                  allOf: [
                    FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
                    FLEET_API_PRIVILEGES.INTEGRATIONS.READ,
                  ],
                },
                FLEET_API_PRIVILEGES.SETUP,
              ],
            },
          ],
        },
      },
      enableQueryVersion: true,
      summary: `Download an agent policy`,
      description: `Download an agent policy by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_download_agent_policy.yaml'),
        },
        validate: {
          request: GetFullAgentPolicyRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => DownloadFullAgentPolicyResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
            404: {
              description: 'Not found.',
              body: genericErrorResponse,
            },
          },
        },
      },
      downloadFullAgentPolicy
    );

  // Get agent manifest
  router.versioned
    .get({
      path: K8S_API_ROUTES.K8S_INFO_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [FLEET_API_PRIVILEGES.AGENT_POLICIES.READ, FLEET_API_PRIVILEGES.SETUP],
            },
          ],
        },
      },
      summary: `Get a full K8s agent manifest`,
      description: `Get the Kubernetes manifest for deploying Elastic Agent.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_k8s_manifest.yaml'),
        },
        validate: {
          request: GetK8sManifestRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetK8sManifestResponseScheme,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getK8sManifest
    );

  // Download agent manifest
  router.versioned
    .get({
      path: K8S_API_ROUTES.K8S_DOWNLOAD_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            {
              anyRequired: [FLEET_API_PRIVILEGES.AGENT_POLICIES.READ, FLEET_API_PRIVILEGES.SETUP],
            },
          ],
        },
      },
      enableQueryVersion: true,
      summary: `Download an agent manifest`,
      description: `Download the Kubernetes manifest for deploying Elastic Agent.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_download_k8s_manifest.yaml'),
        },
        validate: {
          request: GetK8sManifestRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => schema.string(),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
            404: {
              description: 'Not found.',
              body: genericErrorResponse,
            },
          },
        },
      },
      downloadK8sManifest
    );

  router.versioned
    .post({
      path: AGENT_POLICY_API_ROUTES.LIST_OUTPUTS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
            FLEET_API_PRIVILEGES.SETTINGS.READ,
          ],
        },
      },
      summary: `Get outputs for agent policies`,
      description: `Get a list of outputs associated with agent policies.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_list_agent_policy_outputs.yaml'),
        },
        validate: {
          request: GetListAgentPolicyOutputsRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetListAgentPolicyOutputsResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      GetListAgentPolicyOutputsHandler
    );

  router.versioned
    .get({
      path: AGENT_POLICY_API_ROUTES.INFO_OUTPUTS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [
            FLEET_API_PRIVILEGES.AGENT_POLICIES.READ,
            FLEET_API_PRIVILEGES.SETTINGS.READ,
          ],
        },
      },
      summary: `Get outputs for an agent policy`,
      description: `Get a list of outputs associated with agent policy by policy id.`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent_policy_outputs.yaml'),
        },
        validate: {
          request: GetAgentPolicyOutputsRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentPolicyOutputsResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      GetAgentPolicyOutputsHandler
    );
  router.versioned
    .post({
      path: AGENT_POLICY_API_ROUTES.CLEANUP_REVISIONS_PATTERN,
      access: 'internal',
      enableQueryVersion: true,
      security: {
        authz: {
          requiredPrivileges: [
            FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
            FLEET_API_PRIVILEGES.AGENTS.READ,
          ],
        },
      },
      summary: `Run a task to cleanup excess agent policy revisions`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: RunAgentPolicyRevisionsCleanupTaskRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => RunAgentPolicyRevisionsCleanupTaskResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      RunAgentPolicyRevisionsCleanupTaskHandler
    );

  router.versioned
    .post({
      path: AGENT_POLICY_API_ROUTES.PACKAGE_POLICIES_SUMMARY_PATTERN,
      access: 'internal',
      enableQueryVersion: true,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENT_POLICIES.READ],
        },
      },
      summary: `Get a summary of the package policies of agent policies`,
      options: {
        tags: ['oas-tag:Elastic Agent policies'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: GetAgentPoliciesPackagePoliciesSummaryRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentPoliciesPackagePoliciesSummaryResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAgentPoliciesPackagePoliciesSummaryHandler
    );
};
