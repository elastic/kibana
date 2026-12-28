/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import path from 'path';

import { schema } from '@kbn/config-schema';

import type { FleetAuthz } from '../../../common';
import { API_VERSIONS } from '../../../common/constants';
import { getRouteRequiredAuthz, type FleetAuthzRouter } from '../../services/security';
import { parseExperimentalConfigValue } from '../../../common/experimental_features';

import { AGENT_API_ROUTES } from '../../constants';
import {
  GetAgentsRequestSchema,
  GetTagsRequestSchema,
  GetOneAgentRequestSchema,
  GetAgentEffectiveConfigRequestSchema,
  UpdateAgentRequestSchema,
  MigrateSingleAgentRequestSchema,
  BulkMigrateAgentsRequestSchema,
  DeleteAgentRequestSchema,
  PostAgentUnenrollRequestSchema,
  PostBulkAgentUnenrollRequestSchema,
  PostRemoveCollectorRequestSchema,
  PostBulkRemoveCollectorsRequestSchema,
  GetAgentStatusRequestSchema,
  GetAgentDataRequestSchema,
  PostNewAgentActionRequestSchema,
  PostAgentReassignRequestSchema,
  PostBulkAgentReassignRequestSchema,
  PostAgentUpgradeRequestSchema,
  PostBulkAgentUpgradeRequestSchema,
  GetActionStatusRequestSchema,
  PostRequestDiagnosticsActionRequestSchema,
  PostBulkRequestDiagnosticsActionRequestSchema,
  ListAgentUploadsRequestSchema,
  GetAgentUploadFileRequestSchema,
  PostRetrieveAgentsByActionsRequestSchema,
  DeleteAgentUploadFileRequestSchema,
  GetTagsResponseSchema,
  MigrateSingleAgentResponseSchema,
  BulkMigrateAgentsResponseSchema,
} from '../../types';
import * as AgentService from '../../services/agents';
import type { FleetConfigType } from '../..';

import {
  BulkChangeAgentsPrivilegeLevelRequestSchema,
  BulkChangeAgentsPrivilegeLevelResponseSchema,
  ChangeAgentPrivilegeLevelRequestSchema,
  ChangeAgentPrivilegeLevelResponseSchema,
  DeleteAgentResponseSchema,
  DeleteAgentUploadFileResponseSchema,
  GetActionStatusResponseSchema,
  GetAgentDataResponseSchema,
  GetAgentResponseSchema,
  GetAgentStatusResponseSchema,
  GetAgentsResponseSchema,
  GetAvailableAgentVersionsResponseSchema,
  ListAgentUploadsResponseSchema,
  PostAgentRollbackRequestSchema,
  PostAgentRollbackResponseSchema,
  PostBulkActionResponseSchema,
  PostBulkAgentRollbackRequestSchema,
  PostBulkAgentRollbackResponseSchema,
  PostAgentRestartRequestSchema,
  PostAgentRestartResponseSchema,
  PostBulkAgentRestartRequestSchema,
  PostAgentUninstallRequestSchema,
  PostAgentUninstallResponseSchema,
  PostBulkAgentUninstallRequestSchema,
  PostBulkUpdateAgentTagsRequestSchema,
  PostCancelActionRequestSchema,
  PostNewAgentActionResponseSchema,
  PostRetrieveAgentsByActionsResponseSchema,
  PostGenerateAgentsReportRequestSchema,
  PostGenerateAgentsReportResponseSchema,
  GetAgentEffectiveConfigResponseSchema,
} from '../../types/rest_spec/agent';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import { calculateRouteAuthz } from '../../services/security/security';

import { genericErrorResponse } from '../schema/errors';

import {
  getAgentsHandler,
  getAgentTagsHandler,
  getAgentHandler,
  updateAgentHandler,
  deleteAgentHandler,
  getAgentStatusForAgentPolicyHandler,
  postBulkAgentReassignHandler,
  getAgentDataHandler,
  bulkUpdateAgentTagsHandler,
  getAvailableVersionsHandler,
  getActionStatusHandler,
  getAgentUploadsHandler,
  getAgentUploadFileHandler,
  deleteAgentUploadFileHandler,
  postAgentReassignHandler,
  postRetrieveAgentsByActionsHandler,
  getAgentEffectiveConfigHandler,
} from './handlers';
import {
  postNewAgentActionHandlerBuilder,
  postCancelActionHandlerBuilder,
} from './actions_handlers';
import { postAgentUnenrollHandler, postBulkAgentsUnenrollHandler } from './unenroll_handler';
import {
  postBulkRemoveCollectorsHandler,
  postRemoveCollectorHandler,
} from './remove_collector_handler';
import { postAgentUpgradeHandler, postBulkAgentsUpgradeHandler } from './upgrade_handler';
import {
  bulkRequestDiagnosticsHandler,
  requestDiagnosticsHandler,
} from './request_diagnostics_handler';
import { bulkMigrateAgentsHandler, migrateSingleAgentHandler } from './migrate_handlers';
import {
  bulkChangeAgentsPrivilegeLevelHandler,
  changeAgentPrivilegeLevelHandler,
} from './change_privilege_level_handlers';
import { bulkRollbackAgentHandler, rollbackAgentHandler } from './rollback_handlers';
import { bulkRestartAgentsHandler, restartAgentHandler } from './restart_handler';
import { bulkUninstallAgentsHandler, uninstallAgentHandler } from './uninstall_handler';
import { generateReportHandler } from './generate_report_handler';

export const registerAPIRoutes = (router: FleetAuthzRouter, config: FleetConfigType) => {
  const experimentalFeatures = parseExperimentalConfigValue(
    config.enableExperimental || [],
    config.experimentalFeatures || {}
  );
  // Get one
  router.versioned
    .get({
      path: AGENT_API_ROUTES.INFO_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get an agent`,
      description: `Get an agent by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent.yaml'),
        },
        validate: {
          request: GetOneAgentRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentResponseSchema,
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
          },
        },
      },
      getAgentHandler
    );

  if (experimentalFeatures.enableOpAMP) {
    // Get effective config
    router.versioned
      .get({
        path: AGENT_API_ROUTES.EFFECTIVE_CONFIG_PATTERN,
        spaceIsolated: false,
        security: {
          authz: {
            requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
          },
        },
        summary: `Get an agent's effective config`,
        description: `Get an agent's effective config by ID.`,
        options: {
          tags: ['oas-tag:Elastic Agents'],
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.public.v1,
          validate: {
            request: GetAgentEffectiveConfigRequestSchema,
            response: {
              200: {
                description: 'OK: A successful request.',
                body: () => GetAgentEffectiveConfigResponseSchema,
              },
              400: {
                body: genericErrorResponse,
                description: 'A bad request.',
              },
            },
          },
          options: {
            oasOperationObject: () => ({
              responses: {
                200: {
                  content: {
                    'application/json': {
                      examples: {
                        successResponse: {
                          value: {
                            effective_config: {},
                          },
                        },
                      },
                    },
                  },
                },
                400: {
                  content: {
                    'application/json': {
                      examples: {
                        badRequestResponse: {
                          value: {
                            message: 'Bad Request',
                          },
                        },
                      },
                    },
                  },
                },
              },
            }),
          },
        },
        getAgentEffectiveConfigHandler
      );

    // Remove collector (single)
    router.versioned
      .post({
        path: AGENT_API_ROUTES.REMOVE_COLLECTOR_PATTERN,
        spaceIsolated: false,
        security: {
          authz: {
            requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
          },
        },
        summary: `Remove an OpAMP collector`,
        description: `Remove a specific OpAMP collector from the Fleet agents list. Marks the collector as unenrolled. This action does not invalidate API keys, so the collector can reconnect on its own.`,
        options: {
          tags: ['oas-tag:Elastic Agent actions'],
          availability: {
            since: '9.5.0',
            stability: 'experimental',
          },
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.public.v1,
          options: {
            oasOperationObject: () => path.join(__dirname, 'examples/post_remove_collector.yaml'),
          },
          validate: { request: PostRemoveCollectorRequestSchema, response: {} },
        },
        postRemoveCollectorHandler
      );

    // Bulk remove collectors
    router.versioned
      .post({
        path: AGENT_API_ROUTES.BULK_REMOVE_COLLECTORS_PATTERN,
        spaceIsolated: false,
        security: {
          authz: {
            requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
          },
        },
        summary: `Bulk remove OpAMP collectors`,
        description: `Remove multiple OpAMP collectors from the Fleet agents list. Marks the collectors as unenrolled. This action does not invalidate API keys, so collectors can reconnect on their own.`,
        options: {
          tags: ['oas-tag:Elastic Agent actions'],
          availability: {
            since: '9.5.0',
            stability: 'experimental',
          },
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.public.v1,
          options: {
            oasOperationObject: () =>
              path.join(__dirname, 'examples/post_bulk_remove_collectors.yaml'),
          },
          validate: {
            request: PostBulkRemoveCollectorsRequestSchema,
            response: {
              200: {
                description: 'OK: A successful request.',
                body: () => PostBulkActionResponseSchema,
              },
              400: {
                description: 'A bad request.',
                body: genericErrorResponse,
              },
            },
          },
        },
        postBulkRemoveCollectorsHandler
      );
  }

  // Migrate
  // Single agent migration
  router.versioned
    .post({
      path: AGENT_API_ROUTES.MIGRATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Migrate a single agent`,
      description: `Migrate a single agent to another cluster.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_migrate_agent.yaml'),
        },
        validate: {
          request: MigrateSingleAgentRequestSchema,
          response: {
            200: {
              body: () => MigrateSingleAgentResponseSchema,
              description: 'OK: A successful request.',
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
          },
        },
      },

      migrateSingleAgentHandler
    );

  // Bulk migrate multiple agents
  router.versioned
    .post({
      path: AGENT_API_ROUTES.BULK_MIGRATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Migrate multiple agents`,
      description: `Bulk migrate agents to another cluster.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_bulk_migrate_agents.yaml'),
        },
        validate: {
          request: BulkMigrateAgentsRequestSchema,
          response: {
            200: {
              body: () => BulkMigrateAgentsResponseSchema,
              description: 'OK: A successful request.',
            },
            400: {
              body: genericErrorResponse,
              description: 'A bad request.',
            },
          },
        },
      },
      bulkMigrateAgentsHandler
    );

  // Update
  router.versioned
    .put({
      path: AGENT_API_ROUTES.UPDATE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Update an agent by ID`,
      description: `Update an agent by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/put_agent.yaml'),
        },
        validate: {
          request: UpdateAgentRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      updateAgentHandler
    );

  // Bulk Update Tags
  router.versioned
    .post({
      path: AGENT_API_ROUTES.BULK_UPDATE_AGENT_TAGS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Bulk update agent tags`,
      description: `Add or remove tags across multiple agents.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_bulk_update_agent_tags.yaml'),
        },
        validate: {
          request: PostBulkUpdateAgentTagsRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostBulkActionResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      bulkUpdateAgentTagsHandler
    );

  // Delete
  router.versioned
    .delete({
      path: AGENT_API_ROUTES.DELETE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Delete an agent`,
      description: `Delete an agent by ID.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/delete_agent.yaml'),
        },
        validate: {
          request: DeleteAgentRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => DeleteAgentResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      deleteAgentHandler
    );

  // List
  router.versioned
    .get({
      path: AGENT_API_ROUTES.LIST_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get agents`,
      description: `List agents, with optional filtering and pagination.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agents.yaml'),
        },
        validate: {
          request: GetAgentsRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentsResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAgentsHandler
    );

  // List Agent Tags
  router.versioned
    .get({
      path: AGENT_API_ROUTES.LIST_TAGS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get agent tags`,
      description: `Get a list of all tags used across enrolled agents.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent_tags.yaml'),
        },
        validate: {
          request: GetTagsRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetTagsResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAgentTagsHandler
    );

  // Agent actions
  router.versioned
    .post({
      path: AGENT_API_ROUTES.ACTIONS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Create an agent action`,
      description: `Create a new action for a specific agent.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_agent_action.yaml'),
        },
        validate: {
          request: PostNewAgentActionRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostNewAgentActionResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postNewAgentActionHandlerBuilder({
        getAgent: AgentService.getAgentById,
        cancelAgentAction: AgentService.cancelAgentAction,
        createAgentAction: AgentService.createAgentAction,
        getAgentActions: AgentService.getAgentActions,
      })
    );

  router.versioned
    .post({
      path: AGENT_API_ROUTES.CANCEL_ACTIONS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Cancel an agent action`,
      description: `Cancel a pending action for a specific agent.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_cancel_action.yaml'),
        },
        validate: {
          request: PostCancelActionRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostNewAgentActionResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postCancelActionHandlerBuilder({
        getAgent: AgentService.getAgentById,
        cancelAgentAction: AgentService.cancelAgentAction,
        createAgentAction: AgentService.createAgentAction,
        getAgentActions: AgentService.getAgentActions,
      })
    );

  // Get agents by Action_Ids
  router.versioned
    .post({
      path: AGENT_API_ROUTES.LIST_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get agents by action ids`,
      description: `Retrieve agents associated with specific action IDs.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_get_agents_by_actions.yaml'),
        },
        validate: {
          request: PostRetrieveAgentsByActionsRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostRetrieveAgentsByActionsResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postRetrieveAgentsByActionsHandler
    );

  router.versioned
    .post({
      path: AGENT_API_ROUTES.UNENROLL_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Unenroll an agent`,
      description: `Unenroll a specific agent. By default, the agent stops sending data and its API keys are invalidated after it acknowledges the unenroll action. To invalidate the API keys immediately, use \`revoke\`. **Force unenroll** in the UI sends \`revoke: true\`.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_unenroll_agent.yaml'),
        },
        validate: { request: PostAgentUnenrollRequestSchema, response: {} },
      },
      postAgentUnenrollHandler
    );

  router.versioned
    .post({
      path: AGENT_API_ROUTES.REASSIGN_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Reassign an agent`,
      description: `Reassign an agent to a different agent policy.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_reassign_agent.yaml'),
        },
        validate: {
          request: PostAgentReassignRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => schema.object({}),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postAgentReassignHandler
    );

  router.versioned
    .post({
      path: AGENT_API_ROUTES.REQUEST_DIAGNOSTICS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Request agent diagnostics`,
      description: `Request a diagnostics bundle from a specific agent.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_request_diagnostics.yaml'),
        },
        validate: {
          request: PostRequestDiagnosticsActionRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostBulkActionResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      requestDiagnosticsHandler
    );

  router.versioned
    .post({
      path: AGENT_API_ROUTES.BULK_REQUEST_DIAGNOSTICS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Bulk request diagnostics from agents`,
      description: `Request diagnostics bundles from multiple agents.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, 'examples/post_bulk_request_diagnostics.yaml'),
        },
        validate: {
          request: PostBulkRequestDiagnosticsActionRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostBulkActionResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      bulkRequestDiagnosticsHandler
    );

  router.versioned
    .get({
      path: AGENT_API_ROUTES.LIST_UPLOADS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get agent uploads`,
      description: `Get a list of files uploaded by a specific agent.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent_uploads.yaml'),
        },
        validate: {
          request: ListAgentUploadsRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => ListAgentUploadsResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAgentUploadsHandler
    );

  router.versioned
    .get({
      path: AGENT_API_ROUTES.GET_UPLOAD_FILE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get an uploaded file`,
      description: `Get a file uploaded by an agent.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent_upload_file.yaml'),
        },
        validate: {
          request: GetAgentUploadFileRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => schema.stream(), // Readable
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAgentUploadFileHandler
    );

  router.versioned
    .delete({
      path: AGENT_API_ROUTES.DELETE_UPLOAD_FILE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Delete an uploaded file`,
      description: `Delete a file uploaded by an agent.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/delete_agent_upload_file.yaml'),
        },
        validate: {
          request: DeleteAgentUploadFileRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => DeleteAgentUploadFileResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      deleteAgentUploadFileHandler
    );
  // Get agent status for policy
  router.versioned
    // @ts-ignore  https://github.com/elastic/kibana/issues/203170
    .get({
      path: AGENT_API_ROUTES.STATUS_PATTERN,
      spaceIsolated: false,
      // TODO move to kibana authz https://github.com/elastic/kibana/issues/203170
      fleetAuthz: (fleetAuthz: FleetAuthz): boolean =>
        calculateRouteAuthz(
          fleetAuthz,
          getRouteRequiredAuthz('get', AGENT_API_ROUTES.STATUS_PATTERN)
        ).granted,
      summary: `Get an agent status summary`,
      description: `Get a summary of agent statuses for a given agent policy.`,
      options: {
        tags: ['oas-tag:Elastic Agent status'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent_status.yaml'),
        },
        validate: {
          request: GetAgentStatusRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentStatusResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAgentStatusForAgentPolicyHandler
    );
  // Agent data
  router.versioned
    .get({
      path: AGENT_API_ROUTES.DATA_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get incoming agent data`,
      description: `Get the data streams that an agent is actively sending data to.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_agent_data.yaml'),
        },
        validate: {
          request: GetAgentDataRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAgentDataResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAgentDataHandler
    );

  // upgrade agent
  router.versioned
    .post({
      path: AGENT_API_ROUTES.UPGRADE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Upgrade an agent`,
      description: `Upgrade a specific agent to a newer version.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_upgrade_agent.yaml'),
        },
        validate: {
          request: PostAgentUpgradeRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => schema.object({}),
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postAgentUpgradeHandler
    );
  // bulk upgrade
  router.versioned
    .post({
      path: AGENT_API_ROUTES.BULK_UPGRADE_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Bulk upgrade agents`,
      description: `Upgrade multiple agents to a newer version, with optional rollout controls.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_bulk_upgrade_agents.yaml'),
        },
        validate: {
          request: PostBulkAgentUpgradeRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostBulkActionResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postBulkAgentsUpgradeHandler
    );

  // Current actions
  router.versioned
    .get({
      path: AGENT_API_ROUTES.ACTION_STATUS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get an agent action status`,
      description: `Get the current status of recent agent actions.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_action_status.yaml'),
        },
        validate: {
          request: GetActionStatusRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetActionStatusResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getActionStatusHandler
    );

  // Bulk reassign
  router.versioned
    .post({
      path: AGENT_API_ROUTES.BULK_REASSIGN_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Bulk reassign agents`,
      description: `Reassign multiple agents to a different agent policy.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_bulk_reassign_agents.yaml'),
        },
        validate: {
          request: PostBulkAgentReassignRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostBulkActionResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postBulkAgentReassignHandler
    );

  // Bulk unenroll
  router.versioned
    .post({
      path: AGENT_API_ROUTES.BULK_UNENROLL_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Bulk unenroll agents`,
      description: `Unenroll multiple agents. By default, the agents stop sending data and their API keys are invalidated after they acknowledge the unenroll action. To invalidate the API keys immediately, use \`revoke\`. **Force unenroll** in the UI sends \`revoke: true\`.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/post_bulk_unenroll_agents.yaml'),
        },
        validate: {
          request: PostBulkAgentUnenrollRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostBulkActionResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      postBulkAgentsUnenrollHandler
    );

  // Available versions for upgrades
  router.versioned
    .get({
      path: AGENT_API_ROUTES.AVAILABLE_VERSIONS_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.READ],
        },
      },
      summary: `Get available agent versions`,
      description: `Get a list of Elastic Agent versions available for upgrade.`,
      options: {
        tags: ['oas-tag:Elastic Agents'],
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/get_available_versions.yaml'),
        },
        validate: {
          request: {},
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => GetAvailableAgentVersionsResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
      },
      getAvailableVersionsHandler
    );

  // Change agent privilege level
  if (experimentalFeatures.enableAgentPrivilegeLevelChange) {
    router.versioned
      .post({
        path: AGENT_API_ROUTES.PRIVILEGE_LEVEL_CHANGE_PATTERN,
        spaceIsolated: false,
        security: {
          authz: {
            requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
          },
        },
        summary: `Change agent privilege level`,
        description: `Change the privilege level of a single agent to unprivileged.`,
        options: {
          tags: ['oas-tag:Elastic Agents'],
          availability: {
            since: '9.3.0',
            stability: 'experimental',
          },
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.public.v1,
          validate: {
            request: ChangeAgentPrivilegeLevelRequestSchema,
            response: {
              200: {
                description: 'OK: A successful request.',
                body: () => ChangeAgentPrivilegeLevelResponseSchema,
              },
              400: {
                description: 'A bad request.',
                body: genericErrorResponse,
              },
            },
          },
          options: {
            oasOperationObject: () => ({
              requestBody: {
                content: {
                  'application/json': {
                    examples: {
                      changeAgentPrivilegeLevelRequest: {
                        value: {
                          user_info: {
                            username: 'username',
                            groupname: 'groupname',
                            password: 'password',
                          },
                        },
                      },
                    },
                  },
                },
              },
              responses: {
                200: {
                  content: {
                    'application/json': {
                      examples: {
                        successResponse: {
                          value: {
                            actionId: 'actionId',
                          },
                        },
                      },
                    },
                  },
                },
                400: {
                  content: {
                    'application/json': {
                      examples: {
                        badRequestResponse: {
                          value: {
                            message: 'Bad Request',
                          },
                        },
                      },
                    },
                  },
                },
              },
            }),
          },
        },

        changeAgentPrivilegeLevelHandler
      );

    router.versioned
      .post({
        path: AGENT_API_ROUTES.BULK_PRIVILEGE_LEVEL_CHANGE_PATTERN,
        spaceIsolated: false,
        security: {
          authz: {
            requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
          },
        },
        summary: `Bulk change agent privilege level`,
        description: `Change multiple agents' privilege level to unprivileged.`,
        options: {
          tags: ['oas-tag:Elastic Agents'],
          availability: {
            since: '9.3.0',
            stability: 'experimental',
          },
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.public.v1,
          validate: {
            request: BulkChangeAgentsPrivilegeLevelRequestSchema,
            response: {
              200: {
                description: 'OK: A successful request.',
                body: () => BulkChangeAgentsPrivilegeLevelResponseSchema,
              },
              400: {
                description: 'A bad request.',
                body: genericErrorResponse,
              },
            },
          },
          options: {
            oasOperationObject: () => ({
              requestBody: {
                content: {
                  'application/json': {
                    examples: {
                      bulkChangeAgentPrivilegeLevelRequest: {
                        value: {
                          agents: 'agent',
                          user_info: {
                            username: 'username',
                            groupname: 'groupname',
                            password: 'password',
                          },
                        },
                      },
                    },
                  },
                },
              },
              responses: {
                200: {
                  content: {
                    'application/json': {
                      examples: {
                        successResponse: {
                          value: {
                            actionId: 'actionId',
                          },
                        },
                      },
                    },
                  },
                },
                400: {
                  content: {
                    'application/json': {
                      examples: {
                        badRequestResponse: {
                          value: {
                            message: 'Bad Request',
                          },
                        },
                      },
                    },
                  },
                },
              },
            }),
          },
        },

        bulkChangeAgentsPrivilegeLevelHandler
      );

    router.versioned
      .post({
        path: AGENT_API_ROUTES.GENERATE_REPORT_PATTERN,
        access: 'internal',
        enableQueryVersion: true,
        security: {
          authz: {
            requiredPrivileges: [
              FLEET_API_PRIVILEGES.AGENTS.READ,
              FLEET_API_PRIVILEGES.GENERATE_REPORTS.ALL,
            ],
          },
        },
        summary: `Generate agent csv report`,
        options: {
          tags: ['oas-tag:Elastic Agents'],
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.internal.v1,
          validate: {
            request: PostGenerateAgentsReportRequestSchema,
            response: {
              200: {
                description: 'OK: A successful request.',
                body: () => PostGenerateAgentsReportResponseSchema,
              },
              400: {
                description: 'A bad request.',
                body: genericErrorResponse,
              },
            },
          },
        },
        generateReportHandler
      );
  }

  // Upgrade rollback
  if (experimentalFeatures.enableAgentRollback) {
    router.versioned
      .post({
        path: AGENT_API_ROUTES.ROLLBACK_PATTERN,
        spaceIsolated: false,
        security: {
          authz: {
            requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
          },
        },
        summary: `Rollback an agent`,
        description: `Rollback an agent to the previous version.`,
        options: {
          tags: ['oas-tag:Elastic Agent actions'],
          availability: {
            since: '9.4.0',
            stability: 'experimental',
          },
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.public.v1,
          validate: {
            request: PostAgentRollbackRequestSchema,
            response: {
              200: {
                description: 'OK: A successful request.',
                body: () => PostAgentRollbackResponseSchema,
              },
              400: {
                description: 'A bad request.',
                body: genericErrorResponse,
              },
            },
          },
          options: {
            oasOperationObject: () => ({
              responses: {
                200: {
                  content: {
                    'application/json': {
                      examples: {
                        successResponse: {
                          value: {
                            actionId: 'actionId',
                          },
                        },
                      },
                    },
                  },
                },
                400: {
                  content: {
                    'application/json': {
                      examples: {
                        badRequestResponse: {
                          value: {
                            message: 'Bad Request',
                          },
                        },
                      },
                    },
                  },
                },
              },
            }),
          },
        },
        rollbackAgentHandler
      );

    router.versioned
      .post({
        path: AGENT_API_ROUTES.BULK_ROLLBACK_PATTERN,
        spaceIsolated: false,
        security: {
          authz: {
            requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
          },
        },
        summary: `Bulk rollback agents`,
        description: `Rollback multiple agents to the previous version.`,
        options: {
          tags: ['oas-tag:Elastic Agent actions'],
          availability: {
            since: '9.4.0',
            stability: 'experimental',
          },
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.public.v1,
          validate: {
            request: PostBulkAgentRollbackRequestSchema,
            response: {
              200: {
                description: 'OK: A successful request.',
                body: () => PostBulkAgentRollbackResponseSchema,
              },
              400: {
                description: 'A bad request.',
                body: genericErrorResponse,
              },
            },
          },
          options: {
            oasOperationObject: () => ({
              requestBody: {
                content: {
                  'application/json': {
                    examples: {
                      bulkRollbackAgentsRequest: {
                        value: {
                          agents: ['agent-1', 'agent-2'],
                          batchSize: 100,
                          includeInactive: false,
                        },
                      },
                    },
                  },
                },
              },
              responses: {
                200: {
                  content: {
                    'application/json': {
                      examples: {
                        successResponse: {
                          value: {
                            actionIds: ['actionId1', 'actionId2'],
                          },
                        },
                      },
                    },
                  },
                },
                400: {
                  content: {
                    'application/json': {
                      examples: {
                        badRequestResponse: {
                          value: {
                            message: 'Bad Request',
                          },
                        },
                      },
                    },
                  },
                },
              },
            }),
          },
        },
        bulkRollbackAgentHandler
      );
  }

  // Restart agent
  router.versioned
    .post({
      path: AGENT_API_ROUTES.RESTART_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Restart an agent`,
      description: `Restart an Elastic Agent. The request fails when the agent is inactive, on a version earlier than 9.6.0, or enrolled in a hosted agent policy. It also fails with a 409 when the agent already has a pending restart action, unless \`force\` is set.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
        availability: {
          since: '9.6.0',
          stability: 'experimental',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {
          request: PostAgentRestartRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostAgentRestartResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
            409: {
              description: 'A conflict occurred: the agent already has a pending restart action.',
              body: genericErrorResponse,
            },
          },
        },
        options: {
          oasOperationObject: () => ({
            requestBody: {
              content: {
                'application/json': {
                  examples: {
                    restartAgentRequest: {
                      value: {},
                    },
                    forceRestartAgentRequest: {
                      value: {
                        force: true,
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                content: {
                  'application/json': {
                    examples: {
                      successResponse: {
                        value: {
                          actionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
                        },
                      },
                    },
                  },
                },
              },
              400: {
                content: {
                  'application/json': {
                    examples: {
                      badRequestResponse: {
                        value: {
                          message: 'Bad Request',
                        },
                      },
                    },
                  },
                },
              },
              409: {
                content: {
                  'application/json': {
                    examples: {
                      pendingRestartResponse: {
                        value: {
                          statusCode: 409,
                          error: 'Conflict',
                          message:
                            'Agent agent-1 already has a pending restart action a1b2c3d4-e5f6-7890-abcd-ef1234567890. Use force to restart anyway.',
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
      },
      restartAgentHandler
    );

  // Bulk restart agents
  router.versioned
    .post({
      path: AGENT_API_ROUTES.BULK_RESTART_PATTERN,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Bulk restart agents`,
      description: `Restart multiple Elastic Agents. Agents that are enrolled in a hosted policy, are on a version earlier than 9.6.0, or already have a pending restart action (unless \`force\` is set) are excluded from the action and receive individual error results.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
        availability: {
          since: '9.6.0',
          stability: 'experimental',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {
          request: PostBulkAgentRestartRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostAgentRestartResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
        options: {
          oasOperationObject: () => ({
            requestBody: {
              content: {
                'application/json': {
                  examples: {
                    bulkRestartAgentsRequest: {
                      value: {
                        agents: ['agent-1', 'agent-2'],
                        batchSize: 100,
                        includeInactive: false,
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                content: {
                  'application/json': {
                    examples: {
                      successResponse: {
                        value: {
                          actionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
                        },
                      },
                    },
                  },
                },
              },
              400: {
                content: {
                  'application/json': {
                    examples: {
                      badRequestResponse: {
                        value: {
                          message: 'Bad Request',
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
      },
      bulkRestartAgentsHandler
    );

  // Uninstall agent
  router.versioned
    .post({
      path: AGENT_API_ROUTES.UNINSTALL_PATTERN,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Uninstall an agent`,
      description: `Schedule the uninstall of Elastic Agent from its host. Unenroll the agent first. The agent must also support remote uninstall. The uninstall runs after a grace period of 1 to 24 hours (default 1 hour). To cancel it during the grace period, pass the returned \`actionId\` to the cancel agent action endpoint. The request fails if the agent doesn't support remote uninstall, isn't unenrolled, runs unprivileged, or is enrolled in a hosted agent policy.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
        availability: {
          since: '9.7.0',
          stability: 'experimental',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {
          request: PostAgentUninstallRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostAgentUninstallResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
        options: {
          oasOperationObject: () => ({
            requestBody: {
              content: {
                'application/json': {
                  examples: {
                    uninstallAgentRequest: {
                      value: {
                        delay_seconds: 7200,
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                content: {
                  'application/json': {
                    examples: {
                      successResponse: {
                        value: {
                          actionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
                        },
                      },
                    },
                  },
                },
              },
              400: {
                content: {
                  'application/json': {
                    examples: {
                      badRequestResponse: {
                        value: {
                          message: 'Bad Request',
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
      },
      uninstallAgentHandler
    );

  // Bulk uninstall agents
  router.versioned
    .post({
      path: AGENT_API_ROUTES.BULK_UNINSTALL_PATTERN,
      security: {
        authz: {
          requiredPrivileges: [FLEET_API_PRIVILEGES.AGENTS.ALL],
        },
      },
      summary: `Bulk uninstall agents`,
      description: `Schedule the uninstall of multiple agents from their hosts. The uninstall runs after a grace period of 1 to 24 hours (default 1 hour). To cancel it during the grace period, pass the returned \`actionId\` to the cancel agent action endpoint. Agents that don't support remote uninstall, aren't unenrolled, run unprivileged, or are enrolled in a hosted agent policy are skipped and get individual error results.`,
      options: {
        tags: ['oas-tag:Elastic Agent actions'],
        availability: {
          since: '9.7.0',
          stability: 'experimental',
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {
          request: PostBulkAgentUninstallRequestSchema,
          response: {
            200: {
              description: 'OK: A successful request.',
              body: () => PostAgentUninstallResponseSchema,
            },
            400: {
              description: 'A bad request.',
              body: genericErrorResponse,
            },
          },
        },
        options: {
          oasOperationObject: () => ({
            requestBody: {
              content: {
                'application/json': {
                  examples: {
                    bulkUninstallAgentsRequest: {
                      value: {
                        agents: ['agent-1', 'agent-2'],
                        delay_seconds: 7200,
                        batchSize: 100,
                        includeInactive: false,
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                content: {
                  'application/json': {
                    examples: {
                      successResponse: {
                        value: {
                          actionId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
                        },
                      },
                    },
                  },
                },
              },
              400: {
                content: {
                  'application/json': {
                    examples: {
                      badRequestResponse: {
                        value: {
                          message: 'Bad Request',
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
      },
      bulkUninstallAgentsHandler
    );
};
