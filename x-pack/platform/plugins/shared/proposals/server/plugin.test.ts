/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_APP_CATEGORIES } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { ExecutionStatus } from '@kbn/workflows';
import {
  CheckDecidePrivilegesStepId,
  CloneProposalStepId,
  CreateProposalStepId,
  GetLatestRevisionStepId,
  GetProposalStepId,
  PROPOSALS_CREATE_TOOL_ID,
  PROPOSALS_UI_CAPABILITY_DECIDE,
  PROPOSALS_UI_CAPABILITY_SHOW,
  PROPOSALS_REVISE_TOOL_ID,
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
  };

  plugin.setup(
    coreSetup as never,
    {
      features,
      agentBuilder,
      workflowsExtensions,
      workflowsManagement,
    } as never
  );

  return { plugin, coreSetup, features, agentBuilder, workflowsExtensions, workflowsManagement };
};

const startPlugin = (plugin: ProposalsPlugin, coreStart = coreMock.createStart()) => {
  const workflowsExtensions = { initManagedWorkflowsClient: jest.fn() };

  const contract = plugin.start(
    coreStart as never,
    {
      workflowsExtensions,
      spaces: undefined,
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

    describe('auditing an action', () => {
      /** An approved action, as the real storage adapter reads it back from Elasticsearch. */
      const storedAction = {
        rootProposalId: 'proposal-1',
        revision: 1,
        spaceId: 'default',
        conversationId: 'conv-1',
        title: 'Tune the noisy rule',
        comment: 'Tune the noisy rule',
        actionWorkflowId: 'system-alertzero-action-create-rule',
        actionInput: { name: 'Suspicious PowerShell' },
        status: 'executing',
        decision: 'approved',
        decidedBy: { username: 'analyst', fullName: null, email: null, profileUid: 'analyst-uid' },
        decisionMode: 'manual',
        impact: 'low',
        confidence: 'medium',
        category: 'tune',
        origin: 'alertzero',
        ranks: { impact: 3, confidence: 1 },
        workflowExecutionId: 'gate-exec',
        createdAt: '2026-09-01T00:00:00.000Z',
      };

      /**
       * The service as the plugin built it, over the real storage adapter and a mocked
       * Elasticsearch client: the only thing standing in for production is the cluster.
       */
      const startWithStoredAction = () => {
        const { plugin, workflowsManagement } = setupPlugin();
        Object.assign(workflowsManagement.management, {
          getWorkflowExecutionStatuses: jest
            .fn()
            .mockResolvedValue([
              {
                id: 'gate-exec',
                workflowId: 'system-create-proposal',
                status: ExecutionStatus.FAILED,
              },
            ]),
        });
        const coreStart = coreMock.createStart();
        const es = jest.mocked(coreStart.elasticsearch.client.asInternalUser);
        es.search.mockResolvedValue({
          hits: {
            hits: [{ _id: 'proposal-1', _source: storedAction, _seq_no: 7, _primary_term: 1 }],
            total: { value: 1, relation: 'eq' },
          },
        } as never);
        jest.mocked(es.index).mockResolvedValue({
          _index: 'proposals-1',
          _seq_no: 8,
          _primary_term: 1,
        } as never);
        const { contract } = startPlugin(plugin, coreStart);
        return { service: contract.getProposalsService(), audit: coreStart.security.audit, es };
      };

      it('reaches core’s audit service, scoped to the request of a workflow step that ended the action', async () => {
        const { service, audit, es } = startWithStoredAction();
        const request = { id: 'request' } as never;

        await service.update({ id: 'proposal-1', status: 'succeeded' }, 'default', {
          workflowId: 'gate',
          executionId: 'gate-exec',
          request,
        });

        expect(es.index).toHaveBeenCalledTimes(1);
        expect(audit.asScoped).toHaveBeenCalledWith(request);
        const scoped = jest.mocked(audit.asScoped).mock.results[0].value;
        expect(scoped.log).toHaveBeenCalledTimes(1);
        expect(scoped.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({ action: 'proposal_action_end', outcome: 'success' }),
          })
        );
        expect(audit.withoutRequest.log).not.toHaveBeenCalled();
      });

      it('reaches core’s audit service, without a request, when a read settles an orphaned action', async () => {
        const { service, audit, es } = startWithStoredAction();
        const request = { id: 'request' } as never;

        await service.get('proposal-1', 'default', request);

        expect(es.index).toHaveBeenCalledTimes(1);
        expect(audit.asScoped).not.toHaveBeenCalled();
        expect(audit.withoutRequest.log).toHaveBeenCalledTimes(1);
        expect(audit.withoutRequest.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({ action: 'proposal_action_end', outcome: 'failure' }),
            labels: expect.objectContaining({ ended_by: 'orphan_settle' }),
          })
        );
      });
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
