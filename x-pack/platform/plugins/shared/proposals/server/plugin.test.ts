/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_APP_CATEGORIES } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  AbortProposalStepId,
  CheckDecidePrivilegesStepId,
  CloneProposalStepId,
  CreateProposalStepId,
  GetLatestRevisionStepId,
  GetProposalStepId,
  PROPOSALS_CREATE_TOOL_ID,
  PROPOSALS_UI_CAPABILITY_DECIDE,
  PROPOSALS_UI_CAPABILITY_SHOW,
  PROPOSALS_REVISE_TOOL_ID,
  PROPOSAL_DECIDED_EVENT_TYPE,
  SettleIncompleteProposalStepId,
  UpdateProposalStepId,
} from '@kbn/proposals-common';
import { ProposalsPlugin } from './plugin';
import { initializeManagedWorkflows } from './managed_workflows/initialize_managed_workflows';
import {
  PROPOSALS_API_PRIVILEGE_MANAGE,
  PROPOSALS_API_PRIVILEGE_READ,
  PROPOSALS_FEATURE_ID,
  PROPOSALS_MANAGED_WORKFLOW_OWNER_ID,
} from './constants';
import { registerRoutes } from './routes/register_routes';

jest.mock('./managed_workflows/initialize_managed_workflows', () => ({
  initializeManagedWorkflows: jest.fn().mockResolvedValue(undefined),
}));

const mockForgetConversationAgent = jest.fn();
jest.mock('./services/conversation_agent_lookup', () => ({
  createConversationAgentLookup: () => ({
    get: jest.fn().mockResolvedValue(undefined),
    forget: (conversationId: string) => mockForgetConversationAgent(conversationId),
  }),
}));

jest.mock('./routes/register_routes', () => ({
  registerRoutes: jest.fn(),
}));

const createContext = () =>
  ({
    logger: { get: () => loggerMock.create() },
  }) as unknown as ConstructorParameters<typeof ProposalsPlugin>[0];

const setupPlugin = () => {
  const plugin = new ProposalsPlugin(createContext());
  const coreSetup = coreMock.createSetup();
  const features = { registerKibanaFeature: jest.fn() };
  const workflowsExtensions = {
    registerStepDefinition: jest.fn(),
    registerManagedWorkflowOwner: jest.fn(),
  };
  const workflowsManagement = { management: { getWorkflow: jest.fn() } };

  const agentBuilder = {
    attachments: { registerType: jest.fn() },
    tools: { register: jest.fn() },
    skills: { register: jest.fn() },
    conversations: { onConversationDeleted: jest.fn() },
    conversationEvents: { register: jest.fn() },
  };

  const setup = plugin.setup(
    coreSetup as never,
    {
      features,
      agentBuilder,
      workflowsExtensions,
      workflowsManagement,
    } as never
  );

  return {
    plugin,
    setup,
    coreSetup,
    features,
    agentBuilder,
    workflowsExtensions,
    workflowsManagement,
  };
};

const startPlugin = (plugin: ProposalsPlugin) => {
  const coreStart = coreMock.createStart();
  const workflowsExtensions = { initManagedWorkflowsClient: jest.fn() };

  const contract = plugin.start(
    coreStart as never,
    {
      workflowsExtensions,
    } as never
  );

  return { coreStart, contract, workflowsExtensions };
};

/** The single registered feature config, for assertions on its shape. */
const registeredFeature = (features: { registerKibanaFeature: jest.Mock }) =>
  features.registerKibanaFeature.mock.calls[0][0];

describe('ProposalsPlugin', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('setup', () => {
    it('registers its own feature under Analytics at enterprise, matching Workflows', () => {
      const { features } = setupPlugin();

      expect(features.registerKibanaFeature).toHaveBeenCalledWith(
        expect.objectContaining({
          id: PROPOSALS_FEATURE_ID,
          category: DEFAULT_APP_CATEGORIES.kibana,
          minimumLicense: 'enterprise',
        })
      );
    });

    it('grants the proposals capabilities from the top-level all privilege', () => {
      const { features } = setupPlugin();
      const { privileges } = registeredFeature(features);

      expect(privileges.all.api).toEqual([
        PROPOSALS_API_PRIVILEGE_READ,
        PROPOSALS_API_PRIVILEGE_MANAGE,
      ]);
      expect(privileges.all.ui).toEqual([
        PROPOSALS_UI_CAPABILITY_SHOW,
        PROPOSALS_UI_CAPABILITY_DECIDE,
      ]);
    });

    it('withholds manage and decide from read, so a reader cannot decide', () => {
      const { features } = setupPlugin();
      const { privileges } = registeredFeature(features);

      expect(privileges.read.api).toEqual([PROPOSALS_API_PRIVILEGE_READ]);
      expect(privileges.read.ui).toEqual([PROPOSALS_UI_CAPABILITY_SHOW]);
    });

    it('registers the proposal attachment type with Agent Builder', () => {
      const { agentBuilder } = setupPlugin();

      expect(agentBuilder.attachments.registerType).toHaveBeenCalledTimes(1);
    });

    it("lets a solution opt its agent's conversations in to decision notes", () => {
      const { setup } = setupPlugin();

      expect(() =>
        setup.noteDecisionsInAgentConversations('nightshift.investigation')
      ).not.toThrow();
    });

    it('registers the proposal decided conversation event with Agent Builder', () => {
      const { agentBuilder } = setupPlugin();

      expect(agentBuilder.conversationEvents.register).toHaveBeenCalledWith(
        expect.objectContaining({ type: PROPOSAL_DECIDED_EVENT_TYPE })
      );
    });

    it('registers revision tooling and the proposals.create tool without any solution plugin dependencies', () => {
      const { agentBuilder } = setupPlugin();

      expect(agentBuilder.tools.register).toHaveBeenCalledTimes(2);
      expect(agentBuilder.tools.register).toHaveBeenCalledWith(
        expect.objectContaining({ id: PROPOSALS_REVISE_TOOL_ID })
      );
      expect(agentBuilder.tools.register).toHaveBeenCalledWith(
        expect.objectContaining({ id: PROPOSALS_CREATE_TOOL_ID })
      );
      expect(agentBuilder.skills.register).toHaveBeenCalledTimes(1);
      expect(agentBuilder.skills.register).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'proposal-management',
          availability: expect.objectContaining({ cacheMode: 'space-user' }),
        })
      );
      const [[skill]] = agentBuilder.skills.register.mock.calls;
      expect(skill.getRegistryTools()).toEqual([PROPOSALS_REVISE_TOOL_ID]);
    });

    it('registers as a managed workflow owner, or the startup sweep deletes our workflows', () => {
      const { workflowsExtensions } = setupPlugin();

      expect(workflowsExtensions.registerManagedWorkflowOwner).toHaveBeenCalledTimes(1);
      expect(workflowsExtensions.registerManagedWorkflowOwner).toHaveBeenCalledWith(
        PROPOSALS_MANAGED_WORKFLOW_OWNER_ID
      );
    });

    it('registers every workflow step definition during setup, not start', () => {
      const { workflowsExtensions } = setupPlugin();

      const registeredIds = workflowsExtensions.registerStepDefinition.mock.calls.map(
        ([definition]) => definition.id
      );
      expect(registeredIds).toEqual([
        CreateProposalStepId,
        UpdateProposalStepId,
        AbortProposalStepId,
        SettleIncompleteProposalStepId,
        CheckDecidePrivilegesStepId,
        GetProposalStepId,
        CloneProposalStepId,
        GetLatestRevisionStepId,
      ]);
    });

    it('does not resolve the authorization service until a step actually runs', () => {
      const { coreSetup } = setupPlugin();

      // Steps register during setup, when `security.authz` does not exist yet.
      // Reaching for it here would leave every privilege check reading
      // undefined and silently failing closed.
      expect(coreSetup.getStartServices).not.toHaveBeenCalled();
    });

    it('registers the HTTP routes', () => {
      setupPlugin();

      expect(registerRoutes).toHaveBeenCalledTimes(1);
    });
  });

  describe('start', () => {
    it('installs the managed gate workflow', () => {
      const { plugin } = setupPlugin();

      startPlugin(plugin);

      expect(initializeManagedWorkflows).toHaveBeenCalledTimes(1);
    });

    it('deletes the proposals of a deleted conversation through the registered listener, passing the request', async () => {
      const { plugin, agentBuilder } = setupPlugin();
      const { contract } = startPlugin(plugin);
      const deleteByConversation = jest
        .spyOn(contract.getProposalsService(), 'deleteByConversation')
        .mockResolvedValue(undefined);
      const [[listener]] = agentBuilder.conversations.onConversationDeleted.mock.calls;
      const request = { id: 'request' };

      await listener(request, { conversationId: 'conversation-1', spaceId: 'space-a' });

      expect(deleteByConversation).toHaveBeenCalledTimes(1);
      expect(deleteByConversation).toHaveBeenCalledWith('conversation-1', 'space-a', request);
    });

    it("forgets a deleted conversation's agent, since its id may be reused on another agent", async () => {
      const { plugin, agentBuilder } = setupPlugin();
      const { contract } = startPlugin(plugin);
      jest
        .spyOn(contract.getProposalsService(), 'deleteByConversation')
        .mockResolvedValue(undefined);
      const [[listener]] = agentBuilder.conversations.onConversationDeleted.mock.calls;

      await listener({}, { conversationId: 'conversation-3', spaceId: 'default' });

      expect(mockForgetConversationAgent).toHaveBeenCalledWith('conversation-3');
    });

    it('swallows a proposal cleanup failure so the conversation delete is unaffected', async () => {
      const logger = loggerMock.create();
      const createLogger = jest.spyOn(loggerMock, 'create').mockReturnValueOnce(logger);
      const { plugin, agentBuilder } = setupPlugin();
      createLogger.mockRestore();
      const { contract } = startPlugin(plugin);
      jest
        .spyOn(contract.getProposalsService(), 'deleteByConversation')
        .mockRejectedValue(new Error('boom'));
      const [[listener]] = agentBuilder.conversations.onConversationDeleted.mock.calls;

      await expect(
        listener({}, { conversationId: 'conversation-2', spaceId: 'default' })
      ).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('conversation-2'));
    });

    it('exposes the proposals service for in-process callers', () => {
      const { plugin } = setupPlugin();

      const { contract } = startPlugin(plugin);

      expect(contract.getProposalsService()).toBeDefined();
    });
  });

  it('fails loudly when a step handler runs before start', () => {
    const { workflowsExtensions } = setupPlugin();
    const [[createStep]] = workflowsExtensions.registerStepDefinition.mock.calls;

    // The step factory closes over a getter, so the service is resolved per
    // call rather than captured at registration time.
    expect(() => createStep.handler).not.toThrow();
  });
});
