/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type CoreSetup,
  type CoreStart,
  type KibanaRequest,
  type Logger,
  type Plugin,
  type PluginInitializerContext,
} from '@kbn/core/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { PROPOSALS_MANAGED_WORKFLOW_OWNER_ID } from './constants';
import { registerFeatures } from './features';
import { initializeManagedWorkflows } from './managed_workflows/initialize_managed_workflows';
import { registerRoutes } from './routes/register_routes';
import { createConversationExists } from './services/create_conversation_exists';
import {
  createConversationAgentLookup,
  type ConversationAgentLookup,
} from './services/conversation_agent_lookup';
import { createProposalCreator } from './services/create_proposal';
import { ProposalsService } from './services/proposals_service';
import { ActionCatalog } from './services/action_catalog';
import { createProposalPrivilegesChecker } from './services/check_proposal_privileges';
import type { ProposalPrivilegesChecker } from './services/check_proposal_privileges';
import { createProposalUserResolver } from './services/resolve_proposal_user';
import type { ResolveProposalUser } from './services/resolve_proposal_user';
import { createWorkerUserResolver } from './services/resolve_worker_user';
import type { ResolveWorkerUser } from './services/resolve_worker_user';
import { registerProposalAttachment } from './attachments';
import { registerProposalConversationEvents } from './conversation_events';
import { reviseProposalTool } from './agent_builder/tools/revise_proposal_tool';
import { createProposalManagementSkill } from './agent_builder/skills/proposal_management';
import { registerStepDefinitions } from './step_types';
import { createProposalsStorageClient } from './storage/proposals_storage';
import { registerProposalsEbtEvents } from './telemetry/proposal_decided_event';
import { createProposalTool } from './tools/create_proposal_tool';
import type {
  ProposalsPluginSetup,
  ProposalsPluginStart,
  ProposalsSetupDependencies,
  ProposalsStartDependencies,
} from './types';

export class ProposalsPlugin implements Plugin<
  ProposalsPluginSetup,
  ProposalsPluginStart,
  ProposalsSetupDependencies,
  ProposalsStartDependencies
> {
  private readonly logger: Logger;
  private workflowsManagementApi?: WorkflowsServerPluginSetup['management'];
  // `workflowsManagement` is a required plugin, so this is set in setup() and
  // read only from start() onwards; the getter asserts that ordering.
  private proposalsService?: ProposalsService;
  private proposalPrivileges?: ProposalPrivilegesChecker;
  private resolveUser?: ResolveProposalUser;
  private resolveWorkerUser?: ResolveWorkerUser;
  /** Agents whose conversations get a note for each decision on a proposal in them. */
  private readonly decisionNoteAgentIds = new Set<string>();
  private conversationAgentLookup?: ConversationAgentLookup;

  constructor(context: PluginInitializerContext) {
    this.logger = context.logger.get();
  }

  setup(
    coreSetup: CoreSetup<ProposalsStartDependencies>,
    { features, workflowsExtensions, workflowsManagement, agentBuilder }: ProposalsSetupDependencies
  ): ProposalsPluginSetup {
    // The workflows management API is only exposed on the setup contract.
    this.workflowsManagementApi = workflowsManagement.management;

    registerFeatures({ features });
    registerProposalsEbtEvents(coreSetup.analytics);

    const privileges = this.getProposalPrivilegesChecker(coreSetup);
    agentBuilder.tools.register(
      reviseProposalTool({
        getProposalsService: () => this.requireProposalsService(),
        privileges,
      })
    );
    agentBuilder.skills.register(
      createProposalManagementSkill((request) => privileges.canManage(request))
    );

    // The service only exists from start() onwards, but `format()` is never
    // called before then, so it is resolved lazily rather than captured here.
    registerProposalAttachment(agentBuilder, {
      getProposalsService: () => this.requireProposalsService(),
      // Reads go through the internal user, so the formatter has to check the
      // caller's privilege itself — same as every other proposal read surface.
      privileges: this.getProposalPrivilegesChecker(coreSetup),
      logger: this.logger,
    });

    // A decision on a proposal is noted in its conversation, for the people reading it and the agent.
    // `format()` only runs after start, so the service is resolved per call.
    registerProposalConversationEvents(agentBuilder, {
      getProposalsService: () => this.requireProposalsService(),
      privileges: this.getProposalPrivilegesChecker(coreSetup),
      logger: this.logger,
    });

    agentBuilder.conversations.onConversationDeleted(
      async (request, { conversationId, spaceId }) => {
        // Its id may be reused, on another agent, by a conversation created later.
        this.conversationAgentLookup?.forget(conversationId);
        try {
          await this.requireProposalsService().deleteByConversation(
            conversationId,
            spaceId,
            request
          );
        } catch (error) {
          this.logger.warn(
            `Could not delete the proposals of deleted conversation [${conversationId}]: ${error}`
          );
        }
      }
    );

    // Lets an agent propose an action in its own conversation through the gate workflow.
    // Registered in setup but run only after start, so the service is resolved per call.
    agentBuilder.tools.register(
      createProposalTool({
        getProposalsService: () => this.requireProposalsService(),
        getWorkflowsApi: () => this.requireWorkflowsApi(),
        privileges: this.getProposalPrivilegesChecker(coreSetup),
        logger: this.logger,
      })
    );

    // Declares ownership of this plugin's managed workflows. Without it the
    // startup orphan sweep treats every workflow we installed as owned by an
    // unregistered plugin and force-deletes it.
    workflowsExtensions.registerManagedWorkflowOwner(PROPOSALS_MANAGED_WORKFLOW_OWNER_ID);

    registerStepDefinitions({
      workflowsExtensions,
      getProposalsService: () => this.requireProposalsService(),
      // From the execution's fake request, never the step context: a step test
      // can override `workflow.spaceId`, and the privilege check reads this one.
      getSpaceId: (request) => this.getSpaceId(request),
      resolveUser: (request) => this.requireUserResolver()(request),
      resolveWorkerUser: (params) => this.requireWorkerUserResolver()(params),
      // Steps register during setup but only run once Kibana has started, so
      // the authorization service is resolved per call rather than captured
      // here — `security.authz` does not exist yet.
      privileges: this.getProposalPrivilegesChecker(coreSetup),
    });

    registerRoutes({
      router: coreSetup.http.createRouter(),
      logger: this.logger,
      getProposalsService: () => this.requireProposalsService(),
      getSpaceId: (request) => this.getSpaceId(request),
      resolveUser: (request) => this.requireUserResolver()(request),
    });

    return {
      noteDecisionsInAgentConversations: (agentId) => {
        this.decisionNoteAgentIds.add(agentId);
      },
    };
  }

  start(coreStart: CoreStart, plugins: ProposalsStartDependencies): ProposalsPluginStart {
    this.resolveUser = createProposalUserResolver({
      userProfile: coreStart.userProfile,
      security: coreStart.security,
      logger: this.logger,
    });
    this.resolveWorkerUser = createWorkerUserResolver({
      security: coreStart.security,
      getWorkflowsApi: () => this.requireWorkflowsApi(),
      logger: this.logger,
    });

    // Reads and writes go through the internal user; authorization is enforced
    // at the API layer.
    const storage = createProposalsStorageClient({
      esClient: coreStart.elasticsearch.client.asInternalUser,
      logger: this.logger,
    });

    // Internal user, like `conversationExists`: only the agent id is read.
    this.conversationAgentLookup = createConversationAgentLookup({
      esClient: coreStart.elasticsearch.client.asInternalUser,
      logger: this.logger,
    });

    this.proposalsService = new ProposalsService({
      storage,
      esClient: coreStart.elasticsearch.client.asInternalUser,
      logger: this.logger,
      analytics: coreStart.analytics,
      getWorkflowsApi: () => this.requireWorkflowsApi(),
      getAttachmentsClient: (request) =>
        plugins.agentBuilder.attachments.getScopedClient({ request }),
      getConversationClient: (request) =>
        plugins.agentBuilder.conversations.getScopedClient({ request }),
      decisionNoteAgentIds: this.decisionNoteAgentIds,
      getConversationAgentId: (conversationId) =>
        this.requireConversationAgentLookup().get(conversationId),
      // Internal user: the step's acting user may lack access, and only existence matters.
      conversationExists: createConversationExists({
        esClient: coreStart.elasticsearch.client.asInternalUser,
        logger: this.logger,
      }),
      // A gateless proposal is created and decided by the service itself, so
      // the attribution the gate workflow used to resolve is resolved here.
      resolveUser: (request) => this.requireUserResolver()(request),
    });

    void initializeManagedWorkflows({
      workflowsExtensions: plugins.workflowsExtensions,
      logger: this.logger,
    }).catch((error) => {
      this.logger.error(
        `Proposals managed workflow initialization failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    });

    const actionCatalog = new ActionCatalog(
      () => ({
        getWorkflows: (params, spaceId, request) =>
          this.requireWorkflowsApi().getWorkflows(params, spaceId, { request }),
      }),
      this.logger
    );

    return {
      listActions: (spaceId, request, options) => actionCatalog.list(spaceId, request, options),
      getProposalsService: () => this.requireProposalsService(),
      getProposalPrivileges: () => this.requireProposalPrivileges(),
      createProposal: createProposalCreator({
        getProposalsService: () => this.requireProposalsService(),
        getWorkflowsApi: () => this.requireWorkflowsApi(),
        privileges: this.requireProposalPrivileges(),
      }).create,
    };
  }

  private requireWorkflowsApi(): WorkflowsServerPluginSetup['management'] {
    if (!this.workflowsManagementApi) {
      throw new Error(
        'Workflows management API is not available until the proposals plugin has been set up'
      );
    }
    return this.workflowsManagementApi;
  }

  private requireConversationAgentLookup(): ConversationAgentLookup {
    if (!this.conversationAgentLookup) {
      throw new Error(
        'Conversation agent lookup is not available until the proposals plugin has started'
      );
    }
    return this.conversationAgentLookup;
  }

  private requireProposalsService(): ProposalsService {
    if (!this.proposalsService) {
      throw new Error('Proposals service is not available until the proposals plugin has started');
    }
    return this.proposalsService;
  }

  // Resolves security lazily per call, so step registration can use it during setup.
  private getProposalPrivilegesChecker(
    coreSetup: CoreSetup<ProposalsStartDependencies>
  ): ProposalPrivilegesChecker {
    if (!this.proposalPrivileges) {
      this.proposalPrivileges = createProposalPrivilegesChecker({
        getSecurity: async () => (await coreSetup.getStartServices())[1].security,
        logger: this.logger,
      });
    }
    return this.proposalPrivileges;
  }

  private requireProposalPrivileges(): ProposalPrivilegesChecker {
    if (!this.proposalPrivileges) {
      throw new Error(
        'Proposal privileges checker is not available until the proposals plugin has been set up'
      );
    }
    return this.proposalPrivileges;
  }

  private getSpaceId(request: KibanaRequest): string {
    return request.spaceId;
  }

  /**
   * Server-derived so a caller can never attribute a decision to someone else.
   * Built in `start()`, and only ever called from a request handler or a step.
   */
  private requireUserResolver(): ResolveProposalUser {
    if (!this.resolveUser) {
      throw new Error('User resolution is not available until the proposals plugin has started');
    }
    return this.resolveUser;
  }

  private requireWorkerUserResolver(): ResolveWorkerUser {
    if (!this.resolveWorkerUser) {
      throw new Error('Worker users are not available until the proposals plugin has started');
    }
    return this.resolveWorkerUser;
  }

  stop() {}
}
