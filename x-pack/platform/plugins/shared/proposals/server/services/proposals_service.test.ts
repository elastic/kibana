/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { CoreAuditService } from '@kbn/core-security-server';
import { analyticsServiceMock, elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { ExecutionStatus } from '@kbn/workflows';
import {
  DEFAULT_PROPOSAL_TITLE,
  PROPOSAL_ATTACHMENT_TYPE,
  type ListProposalsQuery,
  PROPOSALS_INDEX_NAME,
} from '@kbn/proposals-common';
import type { ProposalDocument, ProposalsStorageClient } from '../storage/proposals_storage';
import { IMPACT_RANK_FIELD } from '../storage/sort_ranks';
import {
  ProposalAlreadyExistsError,
  ProposalConflictError,
  ProposalForbiddenError,
  ProposalInvalidActionInputError,
  ProposalInvalidGateError,
  ProposalInvalidIdError,
  ProposalLookupTruncatedError,
  ProposalNotFoundError,
} from './errors';
import type { CreateProposalParams, ReleaseGateParams } from './proposals_service';
import { ProposalsService } from './proposals_service';

const SPACE_ID = 'default';
/** The release mark every released gateless fixture below carries. */
const RELEASED_AT = '2026-09-01T00:02:00.000Z';
const EXECUTION_ID = 'exec-1';
const request = httpServerMock.createKibanaRequest();
const CALLER = { workflowId: 'gate', executionId: 'gate-exec', request };
const RESOLVE_CALLER = {
  workflowId: 'system-resolve-proposal',
  executionId: 'exec-2',
  request,
  releasedAt: RELEASED_AT,
  triggeredBy: 'proposals',
};

/** The resolved actor, in the shape the service stores. */
const analyst = (username: string, profileUid = `${username}-uid`) => ({
  username,
  fullName: null,
  email: null,
  profileUid,
});

const baseDocument = (overrides: Partial<ProposalDocument> = {}): ProposalDocument => ({
  rootProposalId: 'proposal-1',
  revision: 1,
  spaceId: SPACE_ID,
  conversationId: 'conv-1',
  title: 'Tune the noisy rule',
  comment: 'Tune the noisy rule',
  actionWorkflowId: 'system-alertzero-action-create-rule',
  actionInput: { name: 'Suspicious PowerShell' },
  status: 'pending',
  impact: 'low',
  confidence: 'medium',
  category: 'tune',
  origin: 'alertzero',
  ranks: { impact: 3, confidence: 1 },
  workflowExecutionId: EXECUTION_ID,
  createdAt: '2026-09-01T00:00:00.000Z',
  ...overrides,
});

/** The full query shape, so a test only states the filters it cares about. */
const listQuery = (overrides: Partial<ListProposalsQuery> = {}): ListProposalsQuery => ({
  excludeSuperseded: false,
  excludeExpired: false,
  size: 50,
  from: 0,
  ...overrides,
});

const searchHit = (document: ProposalDocument, id = 'proposal-1') => ({
  _id: id,
  _source: document,
  _seq_no: 7,
  _primary_term: 1,
});

/** An empty ES|QL result, which every `chartsSummary` query defaults to. */
const emptyEsql = () => ({ columns: [], values: [] });

const createStorage = (document?: ProposalDocument) => {
  const hits = document ? [searchHit(document)] : [];
  return {
    index: jest.fn().mockResolvedValue({ _id: 'proposal-1' }),
    delete: jest.fn().mockResolvedValue({ acknowledged: true, result: 'deleted' }),
    search: jest.fn().mockResolvedValue({
      hits: { hits, total: { value: hits.length } },
    }),
    esql: jest.fn().mockResolvedValue(emptyEsql()),
  } as unknown as jest.Mocked<ProposalsStorageClient> & {
    index: jest.Mock;
    delete: jest.Mock;
    search: jest.Mock;
    esql: jest.Mock;
  };
};

const createWorkflowsApi = () => ({
  cancelWorkflowExecution: jest.fn().mockResolvedValue(undefined),
  getWorkflow: jest.fn().mockResolvedValue({
    enabled: true,
    definition: {
      consts: {
        actionMetadata: {
          name: 'Create detection rule',
          category: 'tune',
          impact: 'low',
          reversible: true,
          approvalPolicy: 'always-gate',
        },
      },
    },
  }),
  getWorkflowExecution: jest.fn().mockResolvedValue({
    id: EXECUTION_ID,
    status: ExecutionStatus.WAITING_FOR_INPUT,
    finishedAt: undefined,
    stepExecutions: [
      {
        id: 'step-exec-1',
        stepType: 'waitForApproval',
        status: ExecutionStatus.WAITING_FOR_INPUT,
        startedAt: '2026-09-01T00:01:00.000Z',
      },
    ],
  }),
  getWorkflowExecutionStatuses: jest.fn().mockResolvedValue([
    {
      id: EXECUTION_ID,
      workflowId: 'system-create-proposal',
      status: ExecutionStatus.WAITING_FOR_INPUT,
    },
  ]),
  resumeWorkflowExecution: jest.fn().mockResolvedValue({ resumedBy: 'analyst' }),
  executeWorkflow: jest.fn().mockResolvedValue({ workflowExecutionId: 'exec-2' }),
  getChildWorkflowExecutions: jest.fn().mockResolvedValue([]),
});

/** A deadline that has already passed, independent of the clock the suite runs at. */
const PAST_DEADLINE = '2000-01-01T00:00:00.000Z';

/**
 * The audit trail, as the plugin wires it: one logger per request and one for
 * writes no user made, so an event can be told apart by whose trail it lands in.
 */
const createAudit = () => {
  const scoped = { log: jest.fn() };
  const withoutRequest = { log: jest.fn() };
  const asScoped = jest.fn().mockReturnValue(scoped);
  return {
    asScoped,
    withoutRequest,
    scoped,
    /** Every event logged, whichever trail it went to. */
    events: () => [...scoped.log.mock.calls, ...withoutRequest.log.mock.calls].map(([e]) => e),
  };
};

/** Pass `null` for `workflowsApi` to simulate the API being unavailable. */
const createService = (
  storage: ReturnType<typeof createStorage>,
  workflowsApi: ReturnType<typeof createWorkflowsApi> | null = createWorkflowsApi(),
  /** Omitted, as in most tests, the service audits nothing. */
  audit?: ReturnType<typeof createAudit>
) => {
  const logger = loggerMock.create();
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const analytics = analyticsServiceMock.createAnalyticsServiceStart();
  const attachmentsClient = {
    create: jest.fn().mockResolvedValue({ id: 'attachment-1' }),
    get: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    list: jest.fn(),
    bulkCreate: jest.fn(),
  };
  const getAttachmentsClient = jest.fn().mockResolvedValue(attachmentsClient);
  const resolveUser = jest.fn().mockResolvedValue(analyst('decider'));
  return {
    getAttachmentsClient,
    resolveUser,
    esClient,
    service: new ProposalsService({
      storage,
      esClient,
      logger,
      analytics,
      getWorkflowsApi: () => (workflowsApi ?? undefined) as never,
      getAttachmentsClient,
      resolveUser,
      ...(audit ? { audit: audit as unknown as CoreAuditService } : {}),
    }),
    workflowsApi: workflowsApi ?? createWorkflowsApi(),
    attachmentsClient,
    logger,
    analytics,
  };
};

const releaseParams = (overrides: Partial<ReleaseGateParams> = {}): ReleaseGateParams => ({
  approved: true,
  spaceId: SPACE_ID,
  request: httpServerMock.createKibanaRequest(),
  ...overrides,
});

describe('ProposalsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('refuses a to-do that would run an action workflow', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      // Without this guard, approving would run the action workflow.
      await expect(
        service.create(
          {
            conversationId: 'conv-1',
            comment: 'Tune the noisy rule',
            actionWorkflowId: 'system-alertzero-action-create-rule',
            actionInput: { name: 'Suspicious PowerShell' },
            category: 'todo',
            confidence: 'medium',
            origin: 'nightshift',
            workflowExecutionId: EXECUTION_ID,
          },
          { spaceId: SPACE_ID, request }
        )
      ).rejects.toThrow(ProposalInvalidActionInputError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('accepts a to-do without an action', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Revert the pool-size config change',
          category: 'todo',
          confidence: 'medium',
          origin: 'nightshift',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: expect.objectContaining({ category: 'todo' }) })
      );
    });

    it("titles the attachment card with the proposal's own title over the action's name", async () => {
      const storage = createStorage();
      const { service, attachmentsClient } = createService(storage);

      await service.create(
        {
          conversationId: 'conv-1',
          title: 'Tune the Okta rule',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      // The caller knows the situation the proposal came out of, which the
      // action's own name cannot — the same precedence `category` follows.
      expect(attachmentsClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ title: 'Tune the Okta rule' }),
        })
      );
    });

    it('should store a pending proposal with the category resolved from the action workflow', async () => {
      const storage = createStorage();
      const { service, workflowsApi } = createService(storage);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          actionInput: { name: 'Suspicious PowerShell' },
          impact: 'high',
          confidence: 'high',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request, user: analyst('worker-user') }
      );

      expect(workflowsApi.getWorkflow).toHaveBeenCalledWith(
        'system-alertzero-action-create-rule',
        SPACE_ID,
        request
      );
      expect(proposal.status).toBe('pending');
      expect(proposal.category).toBe('tune');
      expect(proposal.workflowExecutionId).toBe(EXECUTION_ID);
      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({ op_type: 'create', id: proposal.id })
      );
    });

    it('should attach the proposal to its conversation so it renders in the chat', async () => {
      const storage = createStorage();
      const { service, attachmentsClient } = createService(storage);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          actionInput: { name: 'Suspicious PowerShell' },
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      // The id, plus a title the synchronous card label cannot read live. No
      // other field: the proposal is the source of truth, so a snapshot here
      // would keep saying "pending" after the analyst had decided.
      expect(attachmentsClient.create).toHaveBeenCalledWith({
        conversationId: 'conv-1',
        type: 'platform.proposal',
        origin: proposal.id,
        // The action's own name, so the card is distinguishable at a glance.
        data: { proposalId: proposal.id, title: 'Create detection rule' },
        render_inline: true,
      });
    });

    // Not the workflow id: an opaque id reads as a name a caller chose, where
    // a constant plainly reads as the absence of one.
    it('should name the proposal with a constant when neither the caller nor the action does', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({ definition: {} });
      const { service, attachmentsClient } = createService(storage, workflowsApi);

      await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      const [[createArgs]] = storage.index.mock.calls;
      expect(createArgs.document.title).toBe(DEFAULT_PROPOSAL_TITLE);
      expect(attachmentsClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ title: DEFAULT_PROPOSAL_TITLE }),
        })
      );
    });

    // Resolved on write so every reader renders one field instead of re-deriving
    // the chain, and a later rename leaves the record naming what was offered.
    it('should store the action name as the title when the caller supplies none', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          actionInput: { name: 'Suspicious PowerShell' },
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      const [[createArgs]] = storage.index.mock.calls;
      expect(createArgs.document.title).toBe('Create detection rule');
    });

    it("should prefer the caller's title over the action name", async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.create(
        {
          conversationId: 'conv-1',
          title: 'Tune the Okta rule',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          actionInput: { name: 'Suspicious PowerShell' },
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      const [[createArgs]] = storage.index.mock.calls;
      expect(createArgs.document.title).toBe('Tune the Okta rule');
    });

    it('should still return the proposal when the conversation attachment fails', async () => {
      const storage = createStorage();
      const { service, attachmentsClient, logger } = createService(storage);
      attachmentsClient.create.mockRejectedValue(new Error('conversation is read-only'));

      // The gate workflow is already parked on this proposal, so losing the
      // card must not lose the decision it is waiting for.
      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.status).toBe('pending');
      expect(storage.index).toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(proposal.id));
    });

    it('should reject an actionInput the action could never accept', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Create rule',
              category: 'tune',
              approvalPolicy: 'autonomy-dependent',
            },
          },
          triggers: [
            {
              type: 'manual',
              inputs: {
                properties: {
                  actionInput: {
                    type: 'object',
                    properties: { name: { type: 'string' } },
                    required: ['name'],
                  },
                },
              },
            },
          ],
        },
      });
      const { service } = createService(storage, workflowsApi);

      // Caught here rather than after an analyst approves something unrunnable.
      await expect(
        service.create(
          {
            conversationId: 'conv-1',
            comment: 'Tune the noisy rule',
            actionWorkflowId: 'system-alertzero-action-create-rule',
            actionInput: {},
            impact: 'low',
            confidence: 'medium',
            origin: 'alertzero',
            workflowExecutionId: EXECUTION_ID,
          },
          { spaceId: SPACE_ID, request }
        )
      ).rejects.toThrow(ProposalInvalidActionInputError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should fetch the action definition only once while creating', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Create rule',
              category: 'tune',
              approvalPolicy: 'autonomy-dependent',
            },
          },
        },
      });
      const { service } = createService(storage, workflowsApi);

      await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          impact: 'low',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      // Metadata and input validation share the one fetch.
      expect(workflowsApi.getWorkflow).toHaveBeenCalledTimes(1);
    });

    it('should return the action metadata it resolved, so a caller need not fetch it again', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Isolate host',
              category: 'contain',
              approvalPolicy: 'always-gate',
            },
          },
        },
      });
      const { service } = createService(storage, workflowsApi);

      // The gate workflow has to honour `always-gate`, and the creation path
      // already read the definition that declares it.
      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Isolate the host',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          confidence: 'high',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.action?.approvalPolicy).toBe('always-gate');
      expect(workflowsApi.getWorkflow).toHaveBeenCalledTimes(1);
    });

    it('should leave the action metadata unset for a proposal with no action', async () => {
      const storage = createStorage();
      const { service, workflowsApi } = createService(storage);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Rotate the credentials by hand, then approve',
          category: 'respond',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.action).toBeUndefined();
      expect(workflowsApi.getWorkflow).not.toHaveBeenCalled();
    });

    it('should write the sort ranks so Elasticsearch can order the queue', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Contain host',
              category: 'contain',
              impact: 'high',
              approvalPolicy: 'autonomy-dependent',
            },
          },
        },
      });
      const { service } = createService(storage, workflowsApi);

      await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Contain the host',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          confidence: 'high',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs.document).toMatchObject({
        ranks: { impact: 1, confidence: 0 },
      });
    });

    it('should prefer the caller impact over the action metadata', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Create rule',
              category: 'tune',
              impact: 'high',
              approvalPolicy: 'autonomy-dependent',
            },
          },
        },
      });
      const { service } = createService(storage, workflowsApi);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          // A caller that states the impact knows the situation the proposal
          // came out of, which the action's own metadata cannot.
          impact: 'critical',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.impact).toBe('critical');
      expect(proposal.category).toBe('tune');
    });

    it('should fall back to the action impact when the caller omits one', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Create rule',
              category: 'tune',
              impact: 'high',
              approvalPolicy: 'autonomy-dependent',
            },
          },
        },
      });
      const { service } = createService(storage, workflowsApi);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.impact).toBe('high');
    });

    it('should default impact to low when neither the caller nor the action supplies one', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Create rule',
              category: 'tune',
              approvalPolicy: 'autonomy-dependent',
            },
          },
        },
      });
      const { service } = createService(storage, workflowsApi);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      // The impact rank is the queue's primary sort key, so it always has a value.
      expect(proposal.impact).toBe('low');
      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs.document.ranks.impact).toBe(3);
    });

    it('should treat a blank caller value as absent rather than as a value', async () => {
      // A workflow reaches this through Liquid, which renders an absent input
      // as `''` — and `??` cannot tell that from a real value. Unblanked, the
      // caller always wins with an empty string: the action's own metadata is
      // never consulted, no default fires, and the queue drops a proposal it
      // cannot group by category.
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Create rule',
              category: 'tune',
              approvalPolicy: 'autonomy-dependent',
            },
          },
        },
      });
      const { service } = createService(storage, workflowsApi);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          impact: '' as never,
          category: '' as never,
          confidence: '' as never,
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.category).toBe('tune');
      expect(proposal.impact).toBe('low');
      // Required on the stored document, so a blank resolves to the default
      // rather than to an omission.
      expect(proposal.confidence).toBe('medium');
    });

    it('should prefer the caller category over the action metadata', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Create rule',
              category: 'tune',
              approvalPolicy: 'autonomy-dependent',
            },
          },
        },
      });
      const { service } = createService(storage, workflowsApi);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          category: 'contain',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.category).toBe('contain');
    });

    it('should give a proposal with no action the category its caller supplied', async () => {
      const storage = createStorage();
      const { service, workflowsApi } = createService(storage);

      // The only way such a proposal gets one: there is no action metadata to
      // resolve it from, and consumers group the queue by category — so
      // without this it would have nowhere to appear.
      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Rotate the credentials by hand, then approve',
          category: 'contain',
          confidence: 'high',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.category).toBe('contain');
      expect(workflowsApi.getWorkflow).not.toHaveBeenCalled();
    });

    it('should leave the category unset when the action declares no metadata', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({ definition: { consts: {} } });
      const { service } = createService(storage, workflowsApi);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          impact: 'low',
          confidence: 'low',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      // The category vocabulary belongs to the solution that authored the
      // action, so there is no default for this plugin to invent.
      expect(proposal.category).toBeUndefined();
    });

    it('should treat empty template output as absent rather than storing it', async () => {
      const storage = createStorage();
      const { service, workflowsApi } = createService(storage);

      // Liquid renders a missing workflow input as '', and `expiresAt: ''` is
      // rejected outright by the date mapping.
      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Tune the noisy rule',
          actionWorkflowId: '',
          expiresAt: '',
          impact: 'low',
          confidence: 'medium',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.expiresAt).toBeUndefined();
      expect(proposal.actionWorkflowId).toBeUndefined();
      // An empty action id must not look action-bearing.
      expect(workflowsApi.getWorkflow).not.toHaveBeenCalled();
    });

    it('refuses a gated proposal whose execution id is blank', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      // A missing execution id is fail-closed, not a signal that the proposal
      // is gateless: nothing would ever decide this record.
      await expect(
        service.create(
          {
            conversationId: 'conv-1',
            comment: 'Tune the noisy rule',
            confidence: 'medium',
            origin: 'alertzero',
            workflowExecutionId: '',
          },
          { spaceId: SPACE_ID, request }
        )
      ).rejects.toBeInstanceOf(ProposalInvalidGateError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should create a proposal that carries no action', async () => {
      const storage = createStorage();
      const { service, workflowsApi } = createService(storage);

      const proposal = await service.create(
        {
          conversationId: 'conv-1',
          comment: 'Rotate the credentials by hand, then approve',
          impact: 'medium',
          confidence: 'high',
          origin: 'alertzero',
          workflowExecutionId: EXECUTION_ID,
        },
        { spaceId: SPACE_ID, request }
      );

      expect(proposal.actionWorkflowId).toBeUndefined();
      expect(workflowsApi.getWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('assertActionProposable', () => {
    const actionMetadata = {
      name: 'Open an issue',
      category: 'escalate',
      impact: 'low',
      reversible: true,
      approvalPolicy: 'always-gate',
    };
    const withInputSchema = {
      enabled: true,
      definition: {
        consts: { actionMetadata },
        triggers: [
          {
            type: 'manual',
            inputs: {
              properties: {
                actionInput: {
                  type: 'object',
                  properties: { repo: { type: 'string' } },
                  required: ['repo'],
                },
              },
            },
          },
        ],
      },
    };

    it('accepts an input the action declares, returning its metadata', async () => {
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue(withInputSchema);
      const { service } = createService(createStorage(), workflowsApi);

      await expect(
        service.assertActionProposable('wf-open-issue', { repo: 'checkout' }, SPACE_ID, request)
      ).resolves.toMatchObject({ category: 'escalate', approvalPolicy: 'always-gate' });
    });

    it('refuses an input the action does not accept', async () => {
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue(withInputSchema);
      const { service } = createService(createStorage(), workflowsApi);

      await expect(
        service.assertActionProposable('wf-open-issue', {}, SPACE_ID, request)
      ).rejects.toThrow(ProposalInvalidActionInputError);
    });

    it('refuses a workflow the space does not have', async () => {
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue(null);
      const { service } = createService(createStorage(), workflowsApi);

      await expect(
        service.assertActionProposable('wf-missing', {}, SPACE_ID, request)
      ).rejects.toThrow('does not exist in this space');
    });

    it('refuses a disabled workflow', async () => {
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({ ...withInputSchema, enabled: false });
      const { service } = createService(createStorage(), workflowsApi);

      await expect(
        service.assertActionProposable('wf-open-issue', { repo: 'checkout' }, SPACE_ID, request)
      ).rejects.toThrow('is disabled');
    });

    it('refuses a workflow that is not an action workflow', async () => {
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        enabled: true,
        definition: { ...withInputSchema.definition, consts: {} },
      });
      const { service } = createService(createStorage(), workflowsApi);

      await expect(
        service.assertActionProposable('wf-plain', { repo: 'checkout' }, SPACE_ID, request)
      ).rejects.toThrow('is not an action workflow');
    });
  });

  describe('create — caller-supplied id', () => {
    const ID = '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50';
    const idParams = (
      overrides: Partial<CreateProposalParams & { gate: 'workflow' }> = {}
    ): CreateProposalParams => ({
      conversationId: 'conv-1',
      comment: 'Isolate the host for this finding',
      confidence: 'medium' as const,
      origin: 'alertzero' as const,
      workflowExecutionId: EXECUTION_ID,
      id: ID,
      ...overrides,
    });
    const conflict = () => Object.assign(new Error('version conflict'), { statusCode: 409 });

    it('creates the proposal under the supplied id, rooted at itself', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      const proposal = await service.create(idParams(), { spaceId: SPACE_ID, request });

      const [[createArgs]] = storage.index.mock.calls;
      expect(createArgs.id).toBe(ID);
      expect(createArgs.op_type).toBe('create');
      expect(createArgs.document.rootProposalId).toBe(ID);
      expect(proposal.id).toBe(ID);
    });

    it('omitting the id behaves identically to today: a fresh random id every call', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      const first = await service.create(idParams({ id: undefined }), {
        spaceId: SPACE_ID,
        request,
      });
      const second = await service.create(idParams({ id: undefined }), {
        spaceId: SPACE_ID,
        request,
      });

      expect(first.id).not.toBe(second.id);
      expect(first.id).not.toBe(ID);
    });

    it('does not read anything before the create, or on a success', async () => {
      // The atomicity comes from `op_type: 'create'` itself, not from a
      // check-then-create pair in application code.
      const storage = createStorage();
      const { service } = createService(storage);

      await service.create(idParams(), { spaceId: SPACE_ID, request });

      expect(storage.search).not.toHaveBeenCalled();
    });

    it('refuses an id that already exists, reading and returning nothing', async () => {
      const storage = createStorage();
      storage.index.mockRejectedValue(conflict());
      const { service, attachmentsClient } = createService(storage);

      const attempt = service.create(idParams(), { spaceId: SPACE_ID, request });

      await expect(attempt).rejects.toBeInstanceOf(ProposalAlreadyExistsError);
      // Nothing about the existing record, whoever or whichever space owns it,
      // is looked up on the way to the error, so nothing can leak through it.
      expect(storage.search).not.toHaveBeenCalled();
      expect(attachmentsClient.create).not.toHaveBeenCalled();
    });

    it.each([
      ['an empty', ''],
      ['a blank, which no read could find,', '   '],
      ['a longer than routable', 'x'.repeat(257)],
      // 256 characters, but 768 bytes: past Elasticsearch's 512-byte `_id` limit.
      ['a routable but oversized non-ASCII', '€'.repeat(256)],
      ['a "." path segment as an', '.'],
      ['a ".." path segment as an', '..'],
    ])('refuses %s id, writing nothing', async (_label, id) => {
      const storage = createStorage();
      const { service } = createService(storage);

      await expect(
        service.create(idParams({ id }), { spaceId: SPACE_ID, request })
      ).rejects.toBeInstanceOf(ProposalInvalidIdError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('accepts an id as long as the routes allow', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.create(idParams({ id: 'x'.repeat(256) }), { spaceId: SPACE_ID, request });

      expect(storage.index).toHaveBeenCalledWith(expect.objectContaining({ id: 'x'.repeat(256) }));
    });

    it('is a conflict as far as routes and workflows are concerned', async () => {
      const storage = createStorage();
      storage.index.mockRejectedValue(conflict());
      const { service } = createService(storage);

      await expect(
        service.create(idParams(), { spaceId: SPACE_ID, request })
      ).rejects.toBeInstanceOf(ProposalConflictError);
    });

    it('rethrows a conflict on a random id unchanged: only a caller-chosen id can duplicate', async () => {
      const storage = createStorage();
      const error = conflict();
      storage.index.mockRejectedValue(error);
      const { service } = createService(storage);

      await expect(
        service.create(idParams({ id: undefined }), { spaceId: SPACE_ID, request })
      ).rejects.toBe(error);
    });

    it('rethrows a failure that is not a conflict', async () => {
      const storage = createStorage();
      storage.index.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 500 }));
      const { service } = createService(storage);

      await expect(service.create(idParams(), { spaceId: SPACE_ID, request })).rejects.toThrow(
        'boom'
      );
    });

    /**
     * A true multi-request race can only be fully proven against real
     * Elasticsearch, where `op_type: 'create'` is actually atomic. What a unit test
     * can prove is that two calls fired together against a fake that enforces the
     * same "only the first create to reach an id wins, every other throws a
     * conflict" contract produce one proposal and one refusal. The fake's
     * check-and-set is forced apart by a real `await`, so the calls interleave
     * there instead of running one after the other.
     */
    it('lets only one of two concurrent calls with the same id create the proposal', async () => {
      const documents = new Map<string, ProposalDocument>();
      const storage = {
        index: jest.fn(async ({ id, document }: { id: string; document: ProposalDocument }) => {
          await new Promise((resolve) => setImmediate(resolve));
          if (documents.has(id)) {
            throw conflict();
          }
          documents.set(id, document);
          return { _id: id };
        }),
        search: jest.fn(),
      } as unknown as ReturnType<typeof createStorage>;
      const { service: serviceA, attachmentsClient: attachmentsA } = createService(storage);
      const { service: serviceB, attachmentsClient: attachmentsB } = createService(storage);

      const results = await Promise.allSettled([
        serviceA.create(idParams(), { spaceId: SPACE_ID, request }),
        serviceB.create(idParams(), { spaceId: SPACE_ID, request }),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused = results.find(({ status }) => status === 'rejected') as PromiseRejectedResult;
      expect(refused.reason).toBeInstanceOf(ProposalAlreadyExistsError);
      expect(documents.size).toBe(1);
      // Only the winner posted a conversation card.
      expect(attachmentsA.create.mock.calls.length + attachmentsB.create.mock.calls.length).toBe(1);
    });
  });

  describe('releaseGate', () => {
    it('should mark the proposal released before resuming, without deciding it', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);

      const proposal = await service.releaseGate(
        'proposal-1',
        releaseParams({ actionInput: { name: 'Suspicious PowerShell' } })
      );

      // The decision is written by the workflow behind the gate; the mark is
      // what keeps a revision from landing before it does.
      expect(storage.index).toHaveBeenCalledTimes(1);
      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs).toEqual(
        expect.objectContaining({ id: 'proposal-1', if_seq_no: 7, if_primary_term: 1 })
      );
      expect(indexArgs.document.gateReleasedAt).toEqual(expect.any(String));
      expect(indexArgs.document.decision).toBeUndefined();
      expect(storage.index.mock.invocationCallOrder[0]).toBeLessThan(
        workflowsApi.resumeWorkflowExecution.mock.invocationCallOrder[0]
      );
      expect(proposal.gateReleasedAt).toEqual(expect.any(String));
      expect(proposal.decision).toBeUndefined();
      expect(proposal.status).toBe('pending');
    });

    it('should refresh the release mark at once when a person waits on the decision', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams({ fastResume: true }));

      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs.refresh).toBe(true);
    });

    it('should leave the release mark to the next refresh when nobody waits on it', async () => {
      // A close releases every pending gate of the investigation at once, and one scheduled
      // refresh serves them all.
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams());

      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs.refresh).toBeUndefined();
    });

    it('should not resume when a concurrent write moved the proposal first', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);
      storage.index.mockRejectedValue(
        Object.assign(new Error('version conflict'), { statusCode: 409 })
      );

      // A revision that superseded the proposal after it was loaded: resuming
      // now would let the gate adopt and execute that revision instead.
      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should revert the release when the engine turns the resume away', async () => {
      const original = baseDocument();
      const storage = createStorage(original);
      const { service, workflowsApi } = createService(storage);
      storage.index.mockResolvedValueOnce({ _id: 'proposal-1', _seq_no: 8, _primary_term: 1 });
      const refused = Object.assign(new Error('already responded to'), {
        name: 'WorkflowExecutionInvalidStatusError',
      });
      workflowsApi.resumeWorkflowExecution.mockRejectedValue(refused);

      await expect(
        service.releaseGate('proposal-1', releaseParams({ rationale: 'Looks right' }))
      ).rejects.toBe(refused);

      // The record is put back as it was loaded, guarded by the release write's
      // own version, so it can be revised again and keeps no rationale for a
      // decision that never happened.
      expect(storage.index).toHaveBeenCalledTimes(2);
      const [, [revertArgs]] = storage.index.mock.calls;
      expect(revertArgs).toEqual({
        id: 'proposal-1',
        document: original,
        if_seq_no: 8,
        if_primary_term: 1,
      });
    });

    it('should keep the release mark when the resume fails ambiguously', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);
      workflowsApi.resumeWorkflowExecution.mockRejectedValue(new Error('socket hang up'));

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toThrow(
        'socket hang up'
      );

      // The resume may have landed, and lifting the mark under it would let a
      // revision through before the gate writes the decision.
      expect(storage.index).toHaveBeenCalledTimes(1);
    });

    it('should surface the refused resume when its revert loses a race', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi, logger } = createService(storage);
      storage.index
        .mockResolvedValueOnce({ _id: 'proposal-1', _seq_no: 8, _primary_term: 1 })
        .mockRejectedValueOnce(Object.assign(new Error('version conflict'), { statusCode: 409 }));
      const refused = Object.assign(new Error('not waiting for input'), {
        name: 'WorkflowExecutionInvalidStatusError',
      });
      workflowsApi.resumeWorkflowExecution.mockRejectedValue(refused);

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBe(refused);
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('moved before'));
    });

    it('should resume with the explicitly resolved waitForApproval step execution id', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);

      const params = releaseParams();
      await service.releaseGate('proposal-1', params);
      expect(workflowsApi.getWorkflowExecution).toHaveBeenCalledWith(EXECUTION_ID, SPACE_ID, {
        request: params.request,
      });

      expect(workflowsApi.resumeWorkflowExecution).toHaveBeenCalledWith(
        EXECUTION_ID,
        SPACE_ID,
        { approved: true },
        expect.anything(),
        expect.objectContaining({ stepExecutionId: 'step-exec-1' })
      );
    });

    it('should release down the negative branch for a dismissal', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams({ approved: false }));

      expect(workflowsApi.resumeWorkflowExecution).toHaveBeenCalledWith(
        EXECUTION_ID,
        SPACE_ID,
        { approved: false },
        expect.anything(),
        expect.anything()
      );
    });

    it('should not request a fast resume unless the release opts in', async () => {
      const { service, workflowsApi } = createService(createStorage(baseDocument()));

      await service.releaseGate('proposal-1', releaseParams());

      expect(workflowsApi.resumeWorkflowExecution.mock.calls[0][4]).not.toHaveProperty(
        'fastResume'
      );
    });

    it('should pass a fast resume opt-in to the engine', async () => {
      const { service, workflowsApi } = createService(createStorage(baseDocument()));

      await service.releaseGate('proposal-1', releaseParams({ fastResume: true }));

      expect(workflowsApi.resumeWorkflowExecution).toHaveBeenCalledWith(
        EXECUTION_ID,
        SPACE_ID,
        { approved: true },
        expect.anything(),
        expect.objectContaining({ fastResume: true })
      );
    });

    it('should reject an approval whose action input no longer matches the record', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);

      await expect(
        service.releaseGate(
          'proposal-1',
          releaseParams({ actionInput: { name: 'something else' } })
        )
      ).rejects.toBeInstanceOf(ProposalConflictError);

      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should accept an approval whose action input matches under a different key order', async () => {
      const storage = createStorage(
        baseDocument({ actionInput: { name: 'PowerShell', tag: 'a' } })
      );
      const { service, workflowsApi } = createService(storage);

      await service.releaseGate(
        'proposal-1',
        releaseParams({ actionInput: { tag: 'a', name: 'PowerShell' } })
      );

      expect(workflowsApi.resumeWorkflowExecution).toHaveBeenCalled();
    });

    it('should not compare the action input on a dismissal', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);

      // Dismissing does not run the action, so a stale rendering of its input
      // is not a reason to refuse the decision.
      await service.releaseGate(
        'proposal-1',
        releaseParams({ approved: false, actionInput: { name: 'something else' } })
      );

      expect(workflowsApi.resumeWorkflowExecution).toHaveBeenCalled();
    });

    it('should reject when another actor already decided', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved' }));
      const { service } = createService(storage);

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBeInstanceOf(
        ProposalConflictError
      );
    });

    it('should allow a decision while the status is still pending behind the gate', async () => {
      // An approved proposal stays at `pending` until the post-gate steps run,
      // so the guard has to read the decision rather than the status.
      const storage = createStorage(baseDocument({ status: 'pending', decision: undefined }));
      const { service, workflowsApi } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams());

      expect(workflowsApi.resumeWorkflowExecution).toHaveBeenCalled();
    });

    it('should reject a proposal the workflow already settled without a decision', async () => {
      // Attempt exhaustion and a failure before anyone decided both settle the
      // record as `expired` with no decision on it, and can do so long before
      // the deadline passes.
      const storage = createStorage(
        baseDocument({
          status: 'expired',
          decision: undefined,
          expiresAt: '2099-01-01T00:00:00.000Z',
        })
      );
      const { service } = createService(storage);

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBeInstanceOf(
        ProposalConflictError
      );
    });

    it('should reject when the execution is no longer waiting for input', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecution.mockResolvedValue({
        id: EXECUTION_ID,
        status: ExecutionStatus.RUNNING,
        stepExecutions: [],
      });

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      // Still running, so the gate can settle it itself.
      expect(storage.index).not.toHaveBeenCalled();
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should refuse without writing when another release already claimed the gate step', async () => {
      const storage = createStorage(baseDocument({ gateReleasedAt: '2026-09-02T00:00:00.000Z' }));
      const { service, workflowsApi } = createService(storage);
      // The execution keeps reading as waiting until the resumed gate runs.
      workflowsApi.getWorkflowExecution.mockResolvedValue({
        id: EXECUTION_ID,
        status: ExecutionStatus.WAITING_FOR_INPUT,
        finishedAt: undefined,
        stepExecutions: [
          {
            id: 'step-exec-1',
            stepType: 'waitForApproval',
            status: ExecutionStatus.WAITING_FOR_INPUT,
            startedAt: '2026-09-01T00:01:00.000Z',
            hitl: { respondedAt: '2026-09-02T00:00:01.000Z' },
          },
        ],
      });

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toThrow(
        /already being decided/
      );

      // Writing here would move the version the gate's decision write is guarded by.
      expect(storage.index).not.toHaveBeenCalled();
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should settle the proposal and refuse the decision when its gate execution has ended', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecution.mockResolvedValue({
        id: EXECUTION_ID,
        status: ExecutionStatus.CANCELLED,
        stepExecutions: [],
      });

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toThrow(
        /can no longer be decided: The gate execution ended as cancelled/
      );

      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs.document).toEqual(
        expect.objectContaining({
          status: 'expired',
          decidedAt: expect.any(String),
          executionError: expect.stringContaining('cancelled'),
        })
      );
      expect(indexArgs.document.decision).toBeUndefined();
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should refuse the decision without settling the proposal or reading its gate when its deadline has passed', async () => {
      // The live gate expires the record itself; only an ended gate is settled here.
      const storage = createStorage(baseDocument({ expiresAt: PAST_DEADLINE }));
      const { service, workflowsApi } = createService(storage);

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toThrow(
        /passed its decision deadline/
      );

      expect(storage.index).not.toHaveBeenCalled();
      expect(workflowsApi.getWorkflowExecution).not.toHaveBeenCalled();
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should still refuse the decision when settling the proposal of an ended gate fails', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi, logger } = createService(storage);
      workflowsApi.getWorkflowExecution.mockResolvedValue({
        id: EXECUTION_ID,
        status: ExecutionStatus.CANCELLED,
        stepExecutions: [],
      });
      storage.index.mockRejectedValue(new Error('cluster unavailable'));

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toThrow(
        /can no longer be decided/
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('cluster unavailable'));
    });

    it('should still refuse the decision when another actor settled the proposal of an ended gate first', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi, logger } = createService(storage);
      workflowsApi.getWorkflowExecution.mockResolvedValue({
        id: EXECUTION_ID,
        status: ExecutionStatus.CANCELLED,
        stepExecutions: [],
      });
      storage.index.mockRejectedValue(
        Object.assign(new Error('version conflict'), { statusCode: 409 })
      );

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toThrow(
        /can no longer be decided/
      );
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('moved before'));
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should refuse a proposal with no gate execution rather than report success', async () => {
      // Only the gate workflow's create step makes a proposal, and it stamps
      // its own execution id — but a record without one could never be
      // decided, since the decision is written behind the gate. Answering the
      // caller with a 200 would be the worst of the options.
      const storage = createStorage(baseDocument({ workflowExecutionId: undefined }));
      const { service, workflowsApi } = createService(storage);

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should throw when the proposal does not exist in the space', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await expect(service.releaseGate('missing', releaseParams())).rejects.toBeInstanceOf(
        ProposalNotFoundError
      );
    });
  });

  describe('releaseGate annotations', () => {
    it('should write the reason and the rationale alongside the release mark', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.releaseGate(
        'proposal-1',
        releaseParams({
          approved: false,
          dismissReason: 'risk_accepted',
          rationale: 'Noise, not worth a rule',
        })
      );

      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs.document).toEqual(
        expect.objectContaining({
          dismissReason: 'risk_accepted',
          rationale: 'Noise, not worth a rule',
          gateReleasedAt: expect.any(String),
          // The decision is the workflow's to write, not the route's.
          status: 'pending',
        })
      );
      expect(indexArgs.document.decision).toBeUndefined();
      expect(indexArgs.document.decidedAt).toBeUndefined();
    });

    it('should guard the write with the loaded sequence number', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams({ rationale: 'Looks right' }));

      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({ if_seq_no: 7, if_primary_term: 1 })
      );
    });

    it('should still write the release mark when neither annotation was supplied', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams());

      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs.document.gateReleasedAt).toEqual(expect.any(String));
      expect(indexArgs.document.dismissReason).toBeUndefined();
      expect(indexArgs.document.rationale).toBeUndefined();
    });

    it('should leave nothing written when the action input no longer matches', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);

      await expect(
        service.releaseGate(
          'proposal-1',
          releaseParams({
            actionInput: { name: 'something else' },
            rationale: 'Looks right',
          })
        )
      ).rejects.toBeInstanceOf(ProposalConflictError);

      // Every refusal precedes the annotation, so a rejected approval cannot
      // leave a rationale behind for a decision that never happened.
      expect(storage.index).not.toHaveBeenCalled();
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should leave nothing written when the gate is not waiting for input', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecution.mockResolvedValue({
        id: EXECUTION_ID,
        status: ExecutionStatus.RUNNING,
        stepExecutions: [],
      });

      await expect(
        service.releaseGate(
          'proposal-1',
          releaseParams({ approved: false, dismissReason: 'risk_accepted' })
        )
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should leave nothing written when someone else already decided', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved' }));
      const { service } = createService(storage);

      await expect(
        service.releaseGate(
          'proposal-1',
          releaseParams({ approved: false, dismissReason: 'risk_accepted' })
        )
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should surface a losing concurrency race as a conflict', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);
      storage.index.mockRejectedValue(
        Object.assign(new Error('version conflict'), { statusCode: 409 })
      );

      await expect(
        service.releaseGate(
          'proposal-1',
          releaseParams({ approved: false, dismissReason: 'risk_accepted' })
        )
      ).rejects.toBeInstanceOf(ProposalConflictError);
    });
  });

  describe('update', () => {
    it('should record the decision and stamp who and when', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      // The decision and its status land in one call: `approved` + `pending` is
      // not a legal pair, so an approval always says what happens next.
      const proposal = await service.update(
        {
          id: 'proposal-1',
          decision: 'approved',
          status: 'executing',
          decidedBy: analyst('analyst'),
          decisionMode: 'manual',
        },
        SPACE_ID,
        CALLER
      );

      expect(proposal.decision).toBe('approved');
      expect(proposal.decidedBy).toEqual(
        expect.objectContaining({ username: 'analyst', profileUid: 'analyst-uid' })
      );
      expect(proposal.decisionMode).toBe('manual');
      // Stamped by the service, so the recorded moment is the moment written.
      expect(proposal.decidedAt).toEqual(expect.any(String));
    });

    describe('index refresh', () => {
      it('should refresh at once when a person records the decision', async () => {
        const storage = createStorage(baseDocument());
        const { service } = createService(storage);

        await service.update(
          {
            id: 'proposal-1',
            decision: 'approved',
            status: 'executing',
            decidedBy: analyst('analyst'),
            decisionMode: 'manual',
          },
          SPACE_ID,
          CALLER
        );

        expect(storage.index).toHaveBeenCalledWith(expect.objectContaining({ refresh: true }));
      });

      it('should refresh at once when settling a proposal a person decided', async () => {
        const storage = createStorage(
          baseDocument({
            decision: 'approved',
            status: 'executing',
            decisionMode: 'manual',
            decidedAt: '2026-09-01T01:00:00Z',
          })
        );
        const { service } = createService(storage);

        await service.update({ id: 'proposal-1', status: 'succeeded' }, SPACE_ID, CALLER);

        expect(storage.index).toHaveBeenCalledWith(expect.objectContaining({ refresh: true }));
      });

      it('should wait for the next refresh when a Worker auto-approves', async () => {
        const storage = createStorage(baseDocument());
        const { service } = createService(storage);

        await service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing', decisionMode: 'auto' },
          SPACE_ID,
          CALLER
        );

        const [[indexArgs]] = storage.index.mock.calls;
        expect(indexArgs.refresh).toBeUndefined();
      });

      it('should wait for the next refresh when settling a proposal nobody decided', async () => {
        const storage = createStorage(baseDocument());
        const { service } = createService(storage);

        await service.update({ id: 'proposal-1', status: 'expired' }, SPACE_ID, CALLER);

        const [[indexArgs]] = storage.index.mock.calls;
        expect(indexArgs.refresh).toBeUndefined();
      });
    });

    describe('from a caller that skipped manage_proposals', () => {
      it('refuses a gated proposal another execution gates', async () => {
        const storage = createStorage(baseDocument());
        const { service } = createService(storage);

        await expect(
          service.update({ id: 'proposal-1', status: 'expired' }, SPACE_ID, CALLER, {
            unprivileged: true,
          })
        ).rejects.toThrow('is not owned by this workflow execution');
        expect(storage.index).not.toHaveBeenCalled();
      });

      it('settles a gated proposal from its own gate execution', async () => {
        const storage = createStorage(baseDocument());
        const { service } = createService(storage);

        const proposal = await service.update(
          { id: 'proposal-1', status: 'expired' },
          SPACE_ID,
          { ...CALLER, executionId: EXECUTION_ID },
          { unprivileged: true }
        );

        expect(proposal.status).toBe('expired');
      });
    });

    describe('action execution', () => {
      const executing = () =>
        baseDocument({
          decision: 'approved',
          status: 'executing',
          decidedAt: '2026-09-01T01:00:00Z',
        });
      const caller = { workflowId: 'gate', executionId: 'resolve-exec', request };

      it('stamps the action run started by the settling run', async () => {
        const storage = createStorage(executing());
        const { service, workflowsApi } = createService(storage);
        workflowsApi.getChildWorkflowExecutions.mockResolvedValue([
          { workflowId: 'some-other-workflow', executionId: 'other-exec' },
          { workflowId: 'system-alertzero-action-create-rule', executionId: 'action-exec' },
        ]);

        const proposal = await service.update(
          { id: 'proposal-1', status: 'succeeded' },
          SPACE_ID,
          caller,
          { linkActionExecution: true }
        );

        expect(workflowsApi.getChildWorkflowExecutions).toHaveBeenCalledWith(
          'resolve-exec',
          SPACE_ID,
          request
        );
        expect(proposal.actionExecutionId).toBe('action-exec');
        expect(storage.index).toHaveBeenCalledWith(
          expect.objectContaining({
            document: expect.objectContaining({ actionExecutionId: 'action-exec' }),
          })
        );
      });

      it('looks nothing up unless asked to link the action execution', async () => {
        const storage = createStorage(executing());
        const { service, workflowsApi } = createService(storage);

        const proposal = await service.update(
          { id: 'proposal-1', status: 'succeeded' },
          SPACE_ID,
          caller
        );

        expect(workflowsApi.getChildWorkflowExecutions).not.toHaveBeenCalled();
        expect(proposal.actionExecutionId).toBeUndefined();
      });

      it('looks nothing up for an update that does not settle the action', async () => {
        const storage = createStorage(baseDocument());
        const { service, workflowsApi } = createService(storage);

        await service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing' },
          SPACE_ID,
          caller,
          { linkActionExecution: true }
        );

        expect(workflowsApi.getChildWorkflowExecutions).not.toHaveBeenCalled();
      });

      it('still settles the proposal when the run cannot be read', async () => {
        const storage = createStorage(executing());
        const { service, workflowsApi, logger } = createService(storage);
        workflowsApi.getChildWorkflowExecutions.mockRejectedValue(new Error('forbidden'));

        const proposal = await service.update(
          { id: 'proposal-1', status: 'failed', executionError: 'boom' },
          SPACE_ID,
          caller,
          { linkActionExecution: true }
        );

        expect(proposal.status).toBe('failed');
        expect(proposal.actionExecutionId).toBeUndefined();
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('forbidden'));
      });
    });

    describe('decision telemetry', () => {
      it('reports a recorded decision without its reason, rationale or category', async () => {
        const storage = createStorage(baseDocument());
        const { service, analytics } = createService(storage);

        await service.update(
          {
            id: 'proposal-1',
            decision: 'dismissed',
            status: 'no_action',
            decidedBy: analyst('analyst'),
            decisionMode: 'manual',
            dismissReason: 'duplicate',
            rationale: 'customer secret text',
          },
          SPACE_ID,
          CALLER
        );

        expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
        expect(analytics.reportEvent).toHaveBeenCalledWith('proposals_proposal_decided', {
          proposal_id: 'proposal-1',
          decision: 'dismissed',
          decision_mode: 'manual',
          status: 'no_action',
          gate: undefined,
          origin: 'alertzero',
          conversation_id: 'conv-1',
          confidence: 'medium',
          impact: 'low',
        });
        const reported = JSON.stringify(analytics.reportEvent.mock.calls);
        expect(reported).not.toContain('customer secret text');
        expect(reported).not.toContain('duplicate');
      });

      it('reports an auto approval as auto', async () => {
        const storage = createStorage(baseDocument());
        const { service, analytics } = createService(storage);

        await service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing', decisionMode: 'auto' },
          SPACE_ID,
          CALLER
        );

        expect(analytics.reportEvent).toHaveBeenCalledWith(
          'proposals_proposal_decided',
          expect.objectContaining({ decision: 'approved', decision_mode: 'auto' })
        );
      });

      it('reports nothing for an update that records no decision', async () => {
        const storage = createStorage(baseDocument({ decision: 'approved', status: 'executing' }));
        const { service, analytics } = createService(storage);

        await service.update({ id: 'proposal-1', status: 'succeeded' }, SPACE_ID, CALLER);
        await service.update({ id: 'proposal-1', status: 'succeeded' }, SPACE_ID, CALLER);

        expect(analytics.reportEvent).not.toHaveBeenCalled();
      });

      it('reports nothing when the decision is refused', async () => {
        const storage = createStorage(baseDocument({ decision: 'approved', status: 'executing' }));
        const { service, analytics } = createService(storage);

        await expect(
          service.update(
            { id: 'proposal-1', decision: 'dismissed', status: 'no_action' },
            SPACE_ID,
            CALLER
          )
        ).rejects.toThrow(ProposalConflictError);

        expect(analytics.reportEvent).not.toHaveBeenCalled();
      });

      it('reports nothing when the write does not land', async () => {
        const storage = createStorage(baseDocument());
        storage.index.mockRejectedValueOnce(new Error('write failed'));
        const { service, analytics } = createService(storage);

        await expect(
          service.update(
            { id: 'proposal-1', decision: 'approved', status: 'executing' },
            SPACE_ID,
            CALLER
          )
        ).rejects.toThrow();

        expect(analytics.reportEvent).not.toHaveBeenCalled();
      });

      it('does not fail a decision that landed when the reporter throws', async () => {
        const storage = createStorage(baseDocument());
        const { service, analytics } = createService(storage);
        analytics.reportEvent.mockImplementationOnce(() => {
          throw new Error('ebt down');
        });

        const proposal = await service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing' },
          SPACE_ID,
          CALLER
        );

        expect(proposal.decision).toBe('approved');
      });
    });

    describe('action audit', () => {
      const ACTION_WORKFLOW_ID = 'system-alertzero-action-create-rule';
      /** An action approved by a person, before its action has run. */
      const approved = (overrides: Partial<ProposalDocument> = {}) =>
        baseDocument({
          decision: 'approved',
          status: 'executing',
          decidedBy: analyst('analyst'),
          decisionMode: 'manual',
          decidedAt: '2026-09-01T01:00:00.000Z',
          ...overrides,
        });
      /** The event as the audit trail receives it, without core's envelope. */
      const logged = (audit: ReturnType<typeof createAudit>) =>
        audit.events().map(({ message, event, kibana, labels, error }) => ({
          message,
          event,
          kibana,
          labels,
          error,
        }));

      it('audits the start of an action with its labels, for the caller the request names', async () => {
        const storage = createStorage(baseDocument());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update(
          {
            id: 'proposal-1',
            decision: 'approved',
            status: 'executing',
            decidedBy: analyst('analyst'),
            decisionMode: 'manual',
          },
          SPACE_ID,
          CALLER
        );

        expect(audit.asScoped).toHaveBeenCalledTimes(1);
        expect(audit.asScoped).toHaveBeenCalledWith(request);
        expect(audit.withoutRequest.log).not.toHaveBeenCalled();
        expect(logged(audit)).toEqual([
          {
            message: `User is executing action [workflow=${ACTION_WORKFLOW_ID}] of proposal [id=proposal-1]`,
            event: {
              action: 'proposal_action_start',
              category: ['process'],
              type: ['start'],
              outcome: 'unknown',
            },
            kibana: { space_id: SPACE_ID, saved_object: { type: 'proposal', id: 'proposal-1' } },
            labels: {
              action_workflow_id: ACTION_WORKFLOW_ID,
              decided_by: 'analyst',
              decision_mode: 'manual',
            },
            error: undefined,
          },
        ]);
      });

      /**
       * The run a gate hands an answer to: `system-resolve-proposal`, started as a
       * sync child of the gate, so its parent is the execution that gates the record.
       */
      const resolveChild = {
        ...CALLER,
        workflowId: 'system-resolve-proposal',
        executionId: 'resolve-exec',
        parentExecutionId: EXECUTION_ID,
      };
      /** The gate run itself, whose own writes are recovery writes. */
      const gateRun = {
        ...CALLER,
        workflowId: 'system-create-proposal',
        executionId: EXECUTION_ID,
      };

      it.each([
        [
          'a start',
          {
            id: 'proposal-1',
            status: 'executing',
            decision: 'approved',
            decidedBy: analyst('analyst'),
            decisionMode: 'manual',
          } as const,
        ],
        ['an end', { id: 'proposal-1', status: 'succeeded' } as const],
      ])(
        'attributes %s by the resolve run of the gate to the approver, whose request the run carries',
        async (_, params) => {
          const storage = createStorage(
            params.status === 'executing' ? baseDocument() : approved()
          );
          const audit = createAudit();
          const { service } = createService(storage, undefined, audit);

          await service.update(params, SPACE_ID, resolveChild);

          // The step runs under a request that names nobody, so the approver is
          // the user core keeps. Whoever approved the action started this run.
          expect(audit.events()).toHaveLength(1);
          expect(audit.events()[0]).toMatchObject({
            event: {
              action:
                params.status === 'executing' ? 'proposal_action_start' : 'proposal_action_end',
            },
            user: { name: 'analyst', id: 'analyst-uid' },
          });
        }
      );

      it.each([
        ["another gate's child", { ...resolveChild, parentExecutionId: 'other-gate-exec' }],
        ['a run with no parent', { ...resolveChild, parentExecutionId: undefined }],
        ['a child of another workflow', { ...resolveChild, workflowId: 'some-other-workflow' }],
      ])('attributes an end by %s to no user', async (_, caller) => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update({ id: 'proposal-1', status: 'succeeded' }, SPACE_ID, caller);

        expect(audit.events()).toHaveLength(1);
        expect(audit.events()[0]).toMatchObject({ event: { action: 'proposal_action_end' } });
        expect(audit.events()[0].user).toBeUndefined();
      });

      it('attributes the end the gate run itself writes to no user', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        // A recovery write: the approver's decision started the resolve run, and
        // it is that run's writes the approver takes, not what the gate does after.
        await service.update({ id: 'proposal-1', status: 'failed' }, SPACE_ID, gateRun);

        expect(audit.events()).toHaveLength(1);
        expect(audit.events()[0]).toMatchObject({ event: { action: 'proposal_action_end' } });
        expect(audit.events()[0].user).toBeUndefined();
      });

      it('attributes an end by a privileged workflow that does not own the record to no user', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        // `gate-exec` does not gate the proposal, `exec-1` does. The write is
        // allowed — it holds the privilege — but the approver did not cause it,
        // so it must not land in the approver's trail.
        await service.update({ id: 'proposal-1', status: 'succeeded' }, SPACE_ID, CALLER);

        expect(audit.asScoped).toHaveBeenCalledWith(request);
        expect(audit.events()).toHaveLength(1);
        expect(audit.events()[0]).toMatchObject({
          event: { action: 'proposal_action_end', outcome: 'success' },
          labels: { decided_by: 'analyst' },
        });
        expect(audit.events()[0].user).toBeUndefined();
      });

      it('attributes a start by a privileged workflow that does not own the record to no user', async () => {
        const storage = createStorage(baseDocument());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        // An undecided record, approved by a workflow that is not its gate.
        await service.update(
          {
            id: 'proposal-1',
            decision: 'approved',
            status: 'executing',
            decidedBy: analyst('analyst'),
            decisionMode: 'manual',
          },
          SPACE_ID,
          CALLER
        );

        expect(audit.events()).toHaveLength(1);
        expect(audit.events()[0]).toMatchObject({ event: { action: 'proposal_action_start' } });
        expect(audit.events()[0].user).toBeUndefined();
      });

      it('audits the end of a succeeded action, naming the run that executed it', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service, workflowsApi } = createService(storage, undefined, audit);
        workflowsApi.getChildWorkflowExecutions.mockResolvedValue([
          { workflowId: ACTION_WORKFLOW_ID, executionId: 'action-exec' },
        ]);

        await service.update({ id: 'proposal-1', status: 'succeeded' }, SPACE_ID, CALLER, {
          linkActionExecution: true,
        });

        expect(audit.asScoped).toHaveBeenCalledWith(request);
        expect(audit.withoutRequest.log).not.toHaveBeenCalled();
        expect(logged(audit)).toEqual([
          {
            message: `Action [workflow=${ACTION_WORKFLOW_ID}] of proposal [id=proposal-1] succeeded`,
            event: {
              action: 'proposal_action_end',
              category: ['process'],
              type: ['end'],
              outcome: 'success',
            },
            kibana: { space_id: SPACE_ID, saved_object: { type: 'proposal', id: 'proposal-1' } },
            labels: {
              action_workflow_id: ACTION_WORKFLOW_ID,
              action_execution_id: 'action-exec',
              ended_by: 'workflow',
              decided_by: 'analyst',
              decision_mode: 'manual',
            },
            error: undefined,
          },
        ]);
      });

      it('audits the end of a failed action with a fixed code, never the failure text', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update(
          {
            id: 'proposal-1',
            status: 'failed',
            executionError: 'rule "Suspicious PowerShell" not found',
          },
          SPACE_ID,
          CALLER
        );

        expect(audit.asScoped).toHaveBeenCalledWith(request);
        expect(logged(audit)).toEqual([
          {
            message: `Action [workflow=${ACTION_WORKFLOW_ID}] of proposal [id=proposal-1] failed`,
            event: {
              action: 'proposal_action_end',
              category: ['process'],
              type: ['end'],
              outcome: 'failure',
            },
            kibana: { space_id: SPACE_ID, saved_object: { type: 'proposal', id: 'proposal-1' } },
            labels: {
              action_workflow_id: ACTION_WORKFLOW_ID,
              ended_by: 'workflow',
              decided_by: 'analyst',
              decision_mode: 'manual',
            },
            error: { code: 'proposal_action_failed' },
          },
        ]);
        // The input is the action's payload, and the stored failure quotes it.
        expect(JSON.stringify(logged(audit))).not.toContain('Suspicious PowerShell');
      });

      it('audits the settle of an incomplete action the same as any other end', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        // What `proposals.settleIncompleteProposal` writes through `update`: without the
        // privilege, so only the proposal's own gate run may write it.
        await service.update(
          { id: 'proposal-1', status: 'failed' },
          SPACE_ID,
          { ...CALLER, executionId: EXECUTION_ID },
          { unprivileged: true }
        );

        expect(storage.index).toHaveBeenCalledTimes(1);
        expect(audit.asScoped).toHaveBeenCalledWith(request);
        expect(logged(audit)).toMatchObject([
          {
            event: { action: 'proposal_action_end', outcome: 'failure' },
            labels: { ended_by: 'workflow', decided_by: 'analyst', decision_mode: 'manual' },
          },
        ]);
        // The gate's own settle is a recovery write: nobody's act.
        expect(audit.events()[0].user).toBeUndefined();
      });

      it('audits nothing for an update that records no action to start or end', async () => {
        const storage = createStorage(baseDocument());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update(
          { id: 'proposal-1', decision: 'dismissed', status: 'no_action' },
          SPACE_ID,
          CALLER
        );

        expect(audit.asScoped).not.toHaveBeenCalled();
        expect(audit.events()).toEqual([]);
      });

      it('audits nothing for a proposal that carries no action', async () => {
        const storage = createStorage(
          baseDocument({ actionWorkflowId: undefined, actionInput: undefined })
        );
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing' },
          SPACE_ID,
          CALLER
        );

        expect(audit.events()).toEqual([]);
      });

      it('audits an end once only, so a failure handler that writes twice leaves one entry', async () => {
        // What the first write leaves behind, which the second write then reads.
        const failedOnce = approved({ status: 'failed', executionError: 'first' });
        const storage = createStorage(approved());
        storage.search
          // Each write loads the record as the previous write left it.
          .mockResolvedValueOnce({ hits: { hits: [searchHit(approved())], total: { value: 1 } } })
          .mockResolvedValueOnce({ hits: { hits: [searchHit(failedOnce)], total: { value: 1 } } });
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update(
          { id: 'proposal-1', status: 'failed', executionError: 'first' },
          SPACE_ID,
          CALLER
        );
        await service.update(
          { id: 'proposal-1', status: 'failed', executionError: 'second' },
          SPACE_ID,
          CALLER
        );

        expect(storage.index).toHaveBeenCalledTimes(2);
        expect(audit.events()).toHaveLength(1);
        expect(logged(audit)[0]).toMatchObject({ event: { action: 'proposal_action_end' } });
      });

      it('audits nothing for a caller that does not own the proposal', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        // Unprivileged, so held to the gate that owns it: `gate-exec` is not `exec-1`.
        await expect(
          service.update({ id: 'proposal-1', status: 'failed' }, SPACE_ID, CALLER, {
            unprivileged: true,
          })
        ).rejects.toBeInstanceOf(ProposalConflictError);

        expect(storage.index).not.toHaveBeenCalled();
        expect(audit.events()).toEqual([]);
      });

      it('audits nothing when a decided proposal is decided again', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await expect(
          service.update(
            { id: 'proposal-1', decision: 'approved', status: 'executing' },
            SPACE_ID,
            CALLER
          )
        ).rejects.toBeInstanceOf(ProposalConflictError);

        expect(storage.index).not.toHaveBeenCalled();
        expect(audit.events()).toEqual([]);
      });

      it('audits nothing when a settled action is moved to another status', async () => {
        const storage = createStorage(approved({ status: 'succeeded' }));
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await expect(
          service.update({ id: 'proposal-1', status: 'failed' }, SPACE_ID, CALLER)
        ).rejects.toBeInstanceOf(ProposalConflictError);

        expect(storage.index).not.toHaveBeenCalled();
        expect(audit.events()).toEqual([]);
      });

      it('audits nothing when the write does not land', async () => {
        const storage = createStorage(approved());
        storage.index.mockRejectedValueOnce(new Error('write failed'));
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await expect(
          service.update({ id: 'proposal-1', status: 'succeeded' }, SPACE_ID, CALLER)
        ).rejects.toThrow('write failed');

        expect(audit.events()).toEqual([]);
      });

      it('audits nothing for a write that annotates an action without moving its status', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update(
          { id: 'proposal-1', executionError: 'still running' },
          SPACE_ID,
          CALLER
        );

        expect(storage.index).toHaveBeenCalledTimes(1);
        expect(audit.events()).toEqual([]);
      });

      it('does not fail an update that landed when the audit logger throws', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service, logger } = createService(storage, undefined, audit);
        audit.scoped.log.mockImplementationOnce(() => {
          throw new Error('sink closed');
        });

        const proposal = await service.update(
          { id: 'proposal-1', status: 'succeeded' },
          SPACE_ID,
          CALLER
        );

        expect(proposal.status).toBe('succeeded');
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('sink closed'));
      });

      it('does not fail an update that landed when the audit service itself throws', async () => {
        const storage = createStorage(approved());
        const audit = createAudit();
        const { service, logger } = createService(storage, undefined, audit);
        audit.asScoped.mockImplementationOnce(() => {
          throw new Error('audit service down');
        });

        const proposal = await service.update(
          { id: 'proposal-1', status: 'succeeded' },
          SPACE_ID,
          CALLER
        );

        expect(proposal.status).toBe('succeeded');
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('audit service down'));
      });

      it('audits nothing, and warns nothing, when there is no audit service', async () => {
        const storage = createStorage(approved());
        const { service, logger } = createService(storage);

        const proposal = await service.update(
          { id: 'proposal-1', status: 'succeeded' },
          SPACE_ID,
          CALLER
        );

        expect(proposal.status).toBe('succeeded');
        expect(logger.warn).not.toHaveBeenCalled();
      });
    });

    it('should move an approved proposal to a terminal execution state', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'executing' }));
      const { service } = createService(storage);

      const proposal = await service.update(
        { id: 'proposal-1', status: 'succeeded' },
        SPACE_ID,
        CALLER
      );

      expect(proposal.status).toBe('succeeded');
    });

    it.each([
      ['succeeded', 'failed'],
      ['failed', 'succeeded'],
      ['expired', 'no_action'],
      ['no_action', 'succeeded'],
    ] as const)(
      'should refuse to move a proposal that already settled as %s to %s',
      async (settled, target) => {
        const storage = createStorage(baseDocument({ decision: 'approved', status: settled }));
        const { service } = createService(storage);

        // A late on-failure handler must not rewrite an outcome that already
        // happened, so the guard lives here rather than in the workflow YAML.
        // The target differs from the settled status on purpose: re-writing the
        // same one is the idempotent case, covered separately below.
        await expect(
          service.update({ id: 'proposal-1', status: target }, SPACE_ID, CALLER)
        ).rejects.toThrow(ProposalConflictError);
        expect(storage.index).not.toHaveBeenCalled();
      }
    );

    it('should stamp decidedAt when the workflow settles a proposal nobody decided', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      // `chartsSummary` reads `decidedAt` as the "closed" event. A malfunction
      // settling a proposal `expired` while its deadline is still in the future
      // would otherwise read as open until that deadline arrived.
      const proposal = await service.update(
        { id: 'proposal-1', status: 'expired' },
        SPACE_ID,
        CALLER
      );

      expect(proposal.decidedAt).toEqual(expect.any(String));
      // Settled, but nobody decided it.
      expect(proposal.decision).toBeUndefined();
      expect(proposal.decidedBy).toBeUndefined();
      expect(proposal.decisionMode).toBeUndefined();
    });

    it('should not stamp decidedAt while the proposal is still awaiting', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      const proposal = await service.update(
        { id: 'proposal-1', rationale: 'Noted' },
        SPACE_ID,
        CALLER
      );

      expect(proposal.decidedAt).toBeUndefined();
    });

    it('should never move decidedAt once it is set', async () => {
      const storage = createStorage(
        baseDocument({
          decision: 'approved',
          status: 'executing',
          decidedAt: '2026-09-02T00:00:00.000Z',
        })
      );
      const { service } = createService(storage);

      const proposal = await service.update(
        { id: 'proposal-1', status: 'succeeded' },
        SPACE_ID,
        CALLER
      );

      // Write-once: the moment it stopped awaiting does not change because the
      // action later finished.
      expect(proposal.decidedAt).toBe('2026-09-02T00:00:00.000Z');
    });

    it('should accept re-writing the same terminal status, so the failure handler is idempotent', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'failed' }));
      const { service } = createService(storage);

      // Reachable on the normal failure path: the loop records `failed`, the
      // clone then throws, and the workflow-level handler records `failed`
      // again. Refusing that would replace the real error with a conflict
      // about recording it.
      const proposal = await service.update(
        { id: 'proposal-1', status: 'failed', executionError: 'clone unavailable' },
        SPACE_ID,
        CALLER
      );

      expect(proposal.status).toBe('failed');
      expect(proposal.executionError).toBe('clone unavailable');
    });

    it('should reject a decision written without the status it implies', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      // `approved` + `pending` is not a legal pair, so an approval has to say
      // what happens next in the same call.
      await expect(
        service.update({ id: 'proposal-1', decision: 'approved' }, SPACE_ID, CALLER)
      ).rejects.toThrow(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should refuse to move a proposal to superseded, which only revise() establishes', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      // A terminal row with no successor would still read as live.
      await expect(
        service.update({ id: 'proposal-1', status: 'superseded' }, SPACE_ID, CALLER)
      ).rejects.toThrow(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should accept a dismissal written with its status in one call', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      const proposal = await service.update(
        { id: 'proposal-1', decision: 'dismissed', status: 'no_action' },
        SPACE_ID,
        CALLER
      );

      expect(proposal.decision).toBe('dismissed');
      expect(proposal.status).toBe('no_action');
    });

    it('should refuse to overwrite a decision that was already recorded', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'pending' }));
      const { service } = createService(storage);

      // Independent of the status guard: this proposal is still `pending`, so
      // only the decision's own immutability can refuse a second approver.
      await expect(
        service.update({ id: 'proposal-1', decision: 'dismissed' }, SPACE_ID, CALLER)
      ).rejects.toThrow(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should still annotate a proposal whose status already settled', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'failed' }));
      const { service } = createService(storage);

      // Only status transitions and the decision are guarded, which is what
      // lets `clone` mark a failed original as superseded.
      const proposal = await service.update(
        { id: 'proposal-1', rationale: 'Retried as a new proposal' },
        SPACE_ID,
        CALLER
      );

      expect(proposal.rationale).toBe('Retried as a new proposal');
      expect(proposal.status).toBe('failed');
    });

    it.each([
      [undefined, 'pending'],
      [undefined, 'expired'],
      ['dismissed', 'no_action'],
      ['approved', 'no_action'],
      ['approved', 'executing'],
      ['approved', 'succeeded'],
      ['approved', 'failed'],
    ] as const)('should accept the valid pair %s + %s', async (decision, status) => {
      const storage = createStorage(baseDocument({ decision, status: 'pending' }));
      const { service } = createService(storage);

      const proposal = await service.update({ id: 'proposal-1', status }, SPACE_ID, CALLER);

      expect(proposal.status).toBe(status);
      expect(proposal.decision).toBe(decision);
    });

    it.each([
      [undefined, 'executing'],
      [undefined, 'succeeded'],
      [undefined, 'failed'],
      [undefined, 'no_action'],
      ['dismissed', 'executing'],
      ['dismissed', 'succeeded'],
      ['dismissed', 'failed'],
      ['dismissed', 'expired'],
      ['approved', 'expired'],
    ] as const)('should reject the invalid pair %s + %s', async (decision, status) => {
      const storage = createStorage(baseDocument({ decision, status: 'pending' }));
      const { service } = createService(storage);

      // `dismissed` + `executing` would claim an action is running for a
      // proposal that was declined; `expired` means nobody answered, which a
      // decision contradicts.
      await expect(service.update({ id: 'proposal-1', status }, SPACE_ID, CALLER)).rejects.toThrow(
        ProposalConflictError
      );
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should refuse a blank id without issuing an unsearchable ids query', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      // An on-failure handler that fires before creation succeeded resolves its
      // template to ''. Elasticsearch would answer with an opaque shard failure.
      await expect(
        service.update({ id: '', status: 'expired' }, SPACE_ID, CALLER)
      ).rejects.toBeInstanceOf(ProposalNotFoundError);

      expect(storage.search).not.toHaveBeenCalled();
    });

    it('should keep the failure detail when the action failed', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'executing' }));
      const { service } = createService(storage);

      const proposal = await service.update(
        { id: 'proposal-1', status: 'failed', executionError: 'action exploded' },
        SPACE_ID,
        CALLER
      );

      expect(proposal.status).toBe('failed');
      expect(proposal.executionError).toBe('action exploded');
    });

    it('should leave untouched fields alone rather than clearing them', async () => {
      const storage = createStorage(
        baseDocument({ decision: 'approved', status: 'executing', rationale: 'Looks right' })
      );
      const { service } = createService(storage);

      const proposal = await service.update(
        { id: 'proposal-1', status: 'succeeded' },
        SPACE_ID,
        CALLER
      );

      expect(proposal.rationale).toBe('Looks right');
    });
  });

  describe.each(['clone', 'revise'] as const)('%s attachments', (operation) => {
    const original = () =>
      baseDocument(operation === 'clone' ? { decision: 'approved', status: 'failed' } : {});

    it('attaches the successor with its proposal title after linking it', async () => {
      const storage = createStorage(original());
      const { service, attachmentsClient, getAttachmentsClient } = createService(storage);
      attachmentsClient.create.mockImplementation(async () => {
        expect(storage.index).toHaveBeenCalledTimes(2);
        return { id: 'attachment-2' };
      });

      const result = await service[operation]({ id: 'proposal-1' }, SPACE_ID, request);
      const proposalId = typeof result === 'string' ? result : result.proposalId;
      expect(getAttachmentsClient).toHaveBeenCalledWith(request);
      expect(attachmentsClient.create).toHaveBeenCalledTimes(1);
      expect(attachmentsClient.create).toHaveBeenCalledWith({
        conversationId: 'conv-1',
        type: PROPOSAL_ATTACHMENT_TYPE,
        origin: proposalId,
        data: { proposalId, title: 'Tune the noisy rule' },
        render_inline: true,
      });
    });

    it('keeps the successor when attachment creation fails', async () => {
      const { service, attachmentsClient, logger } = createService(createStorage(original()));
      attachmentsClient.create.mockRejectedValue(new Error('attachment unavailable'));
      await expect(
        service[operation]({ id: 'proposal-1' }, SPACE_ID, request)
      ).resolves.toBeDefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to attach proposal')
      );
    });

    it('does not attach an invalid successor', async () => {
      const { service, attachmentsClient } = createService(
        createStorage(baseDocument({ decision: 'dismissed', status: 'no_action' }))
      );
      await expect(
        service[operation]({ id: 'proposal-1' }, SPACE_ID, request)
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(attachmentsClient.create).not.toHaveBeenCalled();
    });

    it.each([409, 503])('does not attach after a failed link write (%s)', async (statusCode) => {
      const storage = createStorage(original());
      const { service, attachmentsClient } = createService(storage);
      storage.index
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(Object.assign(new Error('link failed'), { statusCode }));
      await expect(service[operation]({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toThrow();
      expect(attachmentsClient.create).not.toHaveBeenCalled();
    });
  });

  describe('clone', () => {
    it('inherits the origin, so a retry stays in the queue that raised it', async () => {
      const storage = createStorage(
        baseDocument({ origin: 'nightshift', decision: 'approved', status: 'failed' })
      );
      const { service } = createService(storage);

      await service.clone({ id: 'proposal-1' }, SPACE_ID, request);

      const [[cloneArgs]] = storage.index.mock.calls;
      expect(cloneArgs.document.origin).toBe('nightshift');
    });

    it('carries the failure it re-offers onto the clone, so the queue need not fetch the predecessor', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'failed' }));
      const { service } = createService(storage);

      await service.clone(
        { id: 'proposal-1', executionError: 'rule API rejected it' },
        SPACE_ID,
        request
      );

      const [[cloneArgs]] = storage.index.mock.calls;
      expect(cloneArgs.document).toMatchObject({
        status: 'pending',
        previousExecutionError: 'rule API rejected it',
        // Its own error is the *next* attempt's, which has not happened yet.
        executionError: undefined,
      });
    });

    it('does not carry the release mark onto the retry, which would make it unrevisable', async () => {
      const storage = createStorage(
        baseDocument({
          decision: 'approved',
          status: 'failed',
          gateReleasedAt: '2026-09-02T00:00:00.000Z',
        })
      );
      const { service } = createService(storage);

      await service.clone({ id: 'proposal-1' }, SPACE_ID, request);

      const [[cloneArgs]] = storage.index.mock.calls;
      expect(cloneArgs.document.gateReleasedAt).toBeUndefined();
    });

    it('should inherit the deadline and creation time from the original', async () => {
      const storage = createStorage(
        baseDocument({
          decision: 'approved',
          status: 'failed',
          createdAt: '2026-09-01T00:00:00.000Z',
          expiresAt: '2026-09-04T00:00:00.000Z',
        })
      );
      const { service } = createService(storage);

      const cloneId = await service.clone({ id: 'proposal-1' }, SPACE_ID, request);

      const [[cloneArgs]] = storage.index.mock.calls;
      expect(cloneArgs.id).toBe(cloneId);
      expect(cloneArgs.op_type).toBe('create');
      // The deadline belongs to the analyst, not the attempt: restarting it
      // would let a chain of retries outlive any deadline the queue showed.
      expect(cloneArgs.document).toMatchObject({
        createdAt: '2026-09-01T00:00:00.000Z',
        expiresAt: '2026-09-04T00:00:00.000Z',
      });
    });

    it('should carry the subject over and reset the decision', async () => {
      const storage = createStorage(
        baseDocument({
          decision: 'approved',
          status: 'failed',
          decidedBy: analyst('analyst'),
          decidedAt: '2026-09-02T00:00:00.000Z',
          decisionMode: 'auto',
          executionError: 'action exploded',
          rationale: 'Looks right',
        })
      );
      const { service } = createService(storage);

      await service.clone({ id: 'proposal-1' }, SPACE_ID, request);

      const [[cloneArgs]] = storage.index.mock.calls;
      expect(cloneArgs.document).toMatchObject({
        conversationId: 'conv-1',
        comment: 'Tune the noisy rule',
        actionWorkflowId: 'system-alertzero-action-create-rule',
        actionInput: { name: 'Suspicious PowerShell' },
        impact: 'low',
        confidence: 'medium',
        category: 'tune',
        origin: 'alertzero',
        status: 'pending',
        // The clone points at the same still-parked gate execution, so
        // approving it resumes that execution rather than stranding.
        workflowExecutionId: EXECUTION_ID,
      });
      expect(cloneArgs.document.decision).toBeUndefined();
      expect(cloneArgs.document.decidedBy).toBeUndefined();
      expect(cloneArgs.document.decidedAt).toBeUndefined();
      expect(cloneArgs.document.decisionMode).toBeUndefined();
      expect(cloneArgs.document.executionError).toBeUndefined();
      expect(cloneArgs.document.rationale).toBeUndefined();
    });

    it('should mark the original as superseded by the clone', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'failed' }));
      const { service } = createService(storage);

      const cloneId = await service.clone(
        { id: 'proposal-1', executionError: 'action exploded' },
        SPACE_ID,
        request
      );

      const [, [supersedeArgs]] = storage.index.mock.calls;
      expect(supersedeArgs.id).toBe('proposal-1');
      // Permitted on a proposal that already settled as `failed`, because
      // neither the status nor the decision moves here.
      expect(supersedeArgs.document).toMatchObject({
        supersededBy: cloneId,
        status: 'failed',
        executionError: 'action exploded',
      });
    });

    it('should refuse to clone a proposal that was already superseded', async () => {
      const storage = createStorage(
        baseDocument({ decision: 'approved', status: 'failed', supersededBy: 'proposal-2' })
      );
      const { service } = createService(storage);

      // Overwriting the pointer would orphan the first clone: it would stay
      // live and undecided with nothing referring to it.
      await expect(service.clone({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should create the clone before marking the original, so a lost race shows both', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'failed' }));
      const { service } = createService(storage);
      storage.index
        .mockResolvedValueOnce({ _id: 'clone' })
        .mockRejectedValueOnce(Object.assign(new Error('version conflict'), { statusCode: 409 }));

      await expect(service.clone({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalConflictError
      );

      // Marking first would leave a pointer to a clone that does not exist,
      // hiding the original with nothing live in its place.
      const [[cloneArgs]] = storage.index.mock.calls;
      expect(cloneArgs.op_type).toBe('create');
      expect(cloneArgs.id).not.toBe('proposal-1');
    });

    it('should throw when the original does not exist in the space', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await expect(service.clone({ id: 'missing' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalNotFoundError
      );
    });

    // Reachable as a registered step, so any workflow could otherwise re-open
    // a settled proposal as `pending` and hide the real one behind
    // `supersededBy`. A failed action is the only thing there is to re-offer.
    it.each([
      ['a proposal nobody has decided', { decision: undefined, status: 'pending' as const }],
      [
        'an approval that has not run yet',
        { decision: 'approved' as const, status: 'executing' as const },
      ],
      ['an action that succeeded', { decision: 'approved' as const, status: 'succeeded' as const }],
      ['a dismissal', { decision: 'dismissed' as const, status: 'no_action' as const }],
      ['an expired proposal', { decision: undefined, status: 'expired' as const }],
    ])('should refuse to clone %s', async (_label, overrides) => {
      const storage = createStorage(baseDocument(overrides));
      const { service } = createService(storage);

      await expect(service.clone({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      expect(storage.index).not.toHaveBeenCalled();
    });
  });

  describe('revise', () => {
    it('inherits the origin, so a chain cannot split across two queues', async () => {
      const storage = createStorage(baseDocument({ origin: 'nightshift' }));
      const { service } = createService(storage);

      await service.revise({ id: 'proposal-1', comment: 'Revised' }, SPACE_ID, request);

      // No revise input can move it, and consumers filter on exact equality:
      // a revision that relabelled itself would vanish from the queue showing
      // its predecessor.
      const [[reviseArgs]] = storage.index.mock.calls;
      expect(reviseArgs.document.origin).toBe('nightshift');
    });

    it('keeps the predecessor title when the override is blank', async () => {
      const storage = createStorage(baseDocument({ title: 'Tune the Okta rule' }));
      const { service } = createService(storage);

      await service.revise({ id: 'proposal-1', title: '   ' }, SPACE_ID, request);

      // The revision is written first; the second call marks the predecessor.
      const [[revisionArgs]] = storage.index.mock.calls;
      // A blank is not a rename: clearing the title would strip the proposal of
      // the name `create()` resolved for it, leaving the queue a generic row.
      expect(revisionArgs.document.title).toBe('Tune the Okta rule');
    });

    it('applies a title override, since renaming is exactly what produces a revision', async () => {
      const storage = createStorage(baseDocument({ title: 'Tune noisy rule' }));
      const { service } = createService(storage);

      await service.revise({ id: 'proposal-1', title: 'Tune the Okta rule' }, SPACE_ID, request);

      const [[reviseArgs]] = storage.index.mock.calls;
      expect(reviseArgs.document).toMatchObject({ title: 'Tune the Okta rule' });
    });

    it('keeps the failure the predecessor was re-offered for', async () => {
      // The predecessor is pending, so it never ran: whatever failure it was
      // itself created to re-offer is not this revision's predecessor error.
      const storage = createStorage(
        baseDocument({ previousExecutionError: 'rule API rejected it' })
      );
      const { service } = createService(storage);

      await service.revise({ id: 'proposal-1' }, SPACE_ID, request);

      const [[reviseArgs]] = storage.index.mock.calls;
      // A revision corrects a proposal without running anything, so the
      // retry warning an analyst is about to act on must survive the edit.
      expect(reviseArgs.document.previousExecutionError).toBe('rule API rejected it');
    });

    it('creates a new pending revision and marks the original superseded', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      const result = await service.revise(
        { id: 'proposal-1', comment: 'Tightened the match' },
        SPACE_ID,
        request
      );

      expect(result).toEqual({ proposalId: expect.any(String), revision: 2 });
      expect(result.proposalId).not.toBe('proposal-1');

      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: result.proposalId,
          op_type: 'create',
          document: expect.objectContaining({
            rootProposalId: 'proposal-1',
            supersedes: 'proposal-1',
            revision: 2,
            status: 'pending',
            comment: 'Tightened the match',
            supersededBy: undefined,
            decision: undefined,
          }),
        })
      );
      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'proposal-1',
          document: expect.objectContaining({
            status: 'superseded',
            supersededBy: result.proposalId,
          }),
        })
      );
    });

    it('creates the new revision before marking the original, mirroring clone()', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.revise({ id: 'proposal-1' }, SPACE_ID, request);

      const newRevisionCallOrder = storage.index.mock.invocationCallOrder[0];
      const supersedeCallOrder = storage.index.mock.invocationCallOrder[1];
      expect(newRevisionCallOrder).toBeLessThan(supersedeCallOrder);
    });

    it('inherits createdAt and expiresAt from the original unchanged', async () => {
      const storage = createStorage(
        baseDocument({
          createdAt: '2026-09-01T00:00:00.000Z',
          expiresAt: '2099-01-01T00:00:00.000Z',
        })
      );
      const { service } = createService(storage);

      await service.revise({ id: 'proposal-1' }, SPACE_ID, request);

      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            createdAt: '2026-09-01T00:00:00.000Z',
            expiresAt: '2099-01-01T00:00:00.000Z',
          }),
        })
      );
    });

    it('carries rootProposalId forward unchanged across a multi-hop chain', async () => {
      // Revision 3 of a chain whose root is proposal-1 — revising it must not
      // start a new root, only extend the existing chain.
      const storage = createStorage(
        baseDocument({ rootProposalId: 'proposal-1', supersedes: 'proposal-2', revision: 3 })
      );
      const { service } = createService(storage);

      const result = await service.revise({ id: 'proposal-3' }, SPACE_ID, request);

      expect(result.revision).toBe(4);
      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            rootProposalId: 'proposal-1',
            supersedes: 'proposal-3',
            revision: 4,
          }),
        })
      );
    });

    it('rejects revising a proposal that is already superseded', async () => {
      const storage = createStorage(
        baseDocument({ status: 'superseded', supersededBy: 'proposal-2' })
      );
      const { service } = createService(storage);

      await expect(service.revise({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('rejects revising a proposal that already has a decision', async () => {
      const storage = createStorage(baseDocument({ decision: 'approved', status: 'executing' }));
      const { service } = createService(storage);

      await expect(service.revise({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('rejects revising a proposal whose gate was released but not yet decided', async () => {
      // Still pending and undecided: the gate writes the decision only after
      // it adopts the chain head, so this revision would be what it executes.
      const storage = createStorage(baseDocument({ gateReleasedAt: '2026-09-02T00:00:00.000Z' }));
      const { service } = createService(storage);

      await expect(service.revise({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toThrow(
        /is being decided and cannot be revised/
      );
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('rejects revising a proposal that is not pending (e.g. executing)', async () => {
      const storage = createStorage(baseDocument({ status: 'executing' }));
      const { service } = createService(storage);

      await expect(service.revise({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('does not resume or release the waitForApproval gate', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);

      await service.revise({ id: 'proposal-1' }, SPACE_ID, request);

      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('merges an actionInput override over the original instead of replacing it', async () => {
      const storage = createStorage(
        baseDocument({ actionInput: { name: 'Suspicious PowerShell', severity: 'medium' } })
      );
      const { service } = createService(storage);

      await service.revise(
        { id: 'proposal-1', actionInput: { severity: 'high' } },
        SPACE_ID,
        request
      );

      // The stored input keeps the keys the caller did not mention: a
      // replacement would silently drop `name`, which the action requires.
      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            actionInput: { name: 'Suspicious PowerShell', severity: 'high' },
          }),
        })
      );
    });

    it('validates the merged actionInput against the original action workflow', async () => {
      const storage = createStorage(
        baseDocument({ actionInput: { name: 'Suspicious PowerShell' } })
      );
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        definition: {
          consts: {
            actionMetadata: {
              name: 'Create rule',
              category: 'tune',
              approvalPolicy: 'autonomy-dependent',
            },
          },
          triggers: [
            {
              type: 'manual',
              inputs: {
                properties: {
                  actionInput: {
                    type: 'object',
                    properties: { name: { type: 'string' } },
                    required: ['name'],
                  },
                },
              },
            },
          ],
        },
      });
      const { service } = createService(storage, workflowsApi);

      // The original input was valid; only the override makes it unrunnable.
      // Caught here rather than after the analyst approves the revision.
      await expect(
        service.revise({ id: 'proposal-1', actionInput: { name: 123 } }, SPACE_ID, request)
      ).rejects.toThrow(ProposalInvalidActionInputError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('recomputes the sort ranks when the rating overrides change', async () => {
      const storage = createStorage(
        baseDocument({ impact: 'low', confidence: 'medium', ranks: { impact: 3, confidence: 1 } })
      );
      const { service } = createService(storage);

      await service.revise(
        { id: 'proposal-1', impact: 'critical', confidence: 'low' },
        SPACE_ID,
        request
      );

      // Without the recompute the revision would read `critical` while still
      // sorting as `low`, because the queue orders on the rank mirrors.
      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            impact: 'critical',
            confidence: 'low',
            ranks: { impact: 0, confidence: 2 },
          }),
        })
      );
    });

    it('keeps the inherited rating rank when only the other rating is overridden', async () => {
      const storage = createStorage(
        baseDocument({ impact: 'low', confidence: 'medium', ranks: { impact: 3, confidence: 1 } })
      );
      const { service } = createService(storage);

      await service.revise({ id: 'proposal-1', confidence: 'high' }, SPACE_ID, request);

      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            impact: 'low',
            confidence: 'high',
            ranks: { impact: 3, confidence: 0 },
          }),
        })
      );
    });

    it('retires the revision it created when the predecessor write loses its race', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);
      storage.index
        .mockResolvedValueOnce({ _id: 'revision-1' })
        .mockRejectedValueOnce(Object.assign(new Error('version conflict'), { statusCode: 409 }));

      await expect(service.revise({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalConflictError
      );

      // The losing side must not leave a live, unreferenced second head behind.
      const createdId = storage.index.mock.calls[0][0].id;
      expect(storage.delete).toHaveBeenCalledWith({ id: createdId });
    });

    it('leaves the created revision in place when the predecessor write fails ambiguously', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);
      storage.index
        .mockResolvedValueOnce({ _id: 'revision-1' })
        .mockRejectedValueOnce(new Error('connection reset'));

      // A non-conflict failure does not prove the predecessor write did not land,
      // so the ambiguous case keeps both rows rather than risk orphaning it.
      await expect(service.revise({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toThrow(
        'connection reset'
      );
      expect(storage.delete).not.toHaveBeenCalled();
    });
  });

  describe('a revision racing a release', () => {
    /**
     * Versions every write and refuses a stale one, the way Elasticsearch does.
     * A chain read honours the release sort and otherwise returns the highest
     * revision first: Elasticsearch promises no order, and that is the one that
     * would adopt a successor still waiting to be retired.
     */
    const createVersionedStorage = (original: ProposalDocument) => {
      const storage = createStorage();
      const records = new Map([['proposal-1', { document: original, seqNo: 7 }]]);
      let nextSeqNo = 8;
      /** Runs once, right after the next create lands. */
      const hooks: { afterCreate?: () => Promise<void> } = {};
      storage.search.mockImplementation(
        async ({
          query,
          sort = [],
        }: {
          query: {
            bool: {
              filter: Array<{ ids?: { values: string[] }; term?: { rootProposalId?: string } }>;
            };
          };
          sort?: Array<Record<string, unknown>>;
        }) => {
          const { filter } = query.bool;
          const id = filter.find((clause) => clause.ids)?.ids?.values[0];
          if (id !== undefined) {
            const record = records.get(id);
            const hits = record
              ? [{ ...searchHit(record.document, id), _seq_no: record.seqNo }]
              : [];
            return { hits: { hits } };
          }
          const rootProposalId = filter.find((clause) => clause.term?.rootProposalId)?.term
            ?.rootProposalId;
          const releasedFirst = sort.some((clause) => 'gateReleasedAt' in clause);
          const unreleased = ({ gateReleasedAt }: ProposalDocument) =>
            gateReleasedAt === undefined ? 1 : 0;
          const hits = [...records.entries()]
            .filter(
              ([, { document }]) =>
                document.rootProposalId === rootProposalId && document.supersededBy === undefined
            )
            .sort(
              ([, a], [, b]) =>
                (releasedFirst ? unreleased(a.document) - unreleased(b.document) : 0) ||
                b.document.revision - a.document.revision
            )
            .slice(0, 1)
            .map(([liveId, { document, seqNo }]) => ({
              ...searchHit(document, liveId),
              _seq_no: seqNo,
            }));
          return { hits: { hits } };
        }
      );
      storage.delete.mockImplementation(async ({ id }: { id: string }) => {
        records.delete(id);
        return { acknowledged: true, result: 'deleted' };
      });
      storage.index.mockImplementation(
        async ({
          id,
          document,
          op_type: opType,
          if_seq_no: ifSeqNo,
        }: {
          id: string;
          document: ProposalDocument;
          op_type?: string;
          if_seq_no?: number;
        }) => {
          const current = records.get(id);
          if (
            (opType === 'create' && current) ||
            (ifSeqNo !== undefined && current?.seqNo !== ifSeqNo)
          ) {
            throw Object.assign(new Error('version conflict'), { statusCode: 409 });
          }
          const seqNo = nextSeqNo++;
          records.set(id, { document, seqNo });
          if (opType === 'create') {
            const { afterCreate } = hooks;
            hooks.afterCreate = undefined;
            await afterCreate?.();
          }
          return { _id: id, _seq_no: seqNo, _primary_term: 1 };
        }
      );
      return { storage, records, hooks };
    };

    it('refuses a revision once the gate is released, so the gate executes what was approved', async () => {
      const { storage, records } = createVersionedStorage(baseDocument());
      const { service } = createService(storage);

      await service.releaseGate(
        'proposal-1',
        releaseParams({ actionInput: { name: 'Suspicious PowerShell' } })
      );

      await expect(
        service.revise(
          { id: 'proposal-1', actionInput: { name: 'Something else' } },
          SPACE_ID,
          request
        )
      ).rejects.toBeInstanceOf(ProposalConflictError);

      // Still the only revision and the head of its chain, so the gate's
      // `getLatestRevision` adopts it with the input the approver was shown.
      expect(records.size).toBe(1);
      const head = records.get('proposal-1')?.document;
      expect(head).toMatchObject({
        status: 'pending',
        actionInput: { name: 'Suspicious PowerShell' },
      });
      expect(head?.supersededBy).toBeUndefined();
    });

    it('adopts the released revision over a losing revise successor not yet retired', async () => {
      const { storage, records, hooks } = createVersionedStorage(baseDocument());
      const { service } = createService(storage);
      let adopted: Awaited<ReturnType<ProposalsService['getLatestRevision']>> | undefined;
      // The revise passed its checks before the mark and has created its
      // successor. The release lands now, and the gate adopts the head before
      // the revise's predecessor write fails and its successor is retired.
      hooks.afterCreate = async () => {
        await service.releaseGate(
          'proposal-1',
          releaseParams({ actionInput: { name: 'Suspicious PowerShell' } })
        );
        adopted = await service.getLatestRevision('proposal-1', SPACE_ID);
      };

      await expect(
        service.revise(
          { id: 'proposal-1', actionInput: { name: 'Something else' } },
          SPACE_ID,
          request
        )
      ).rejects.toBeInstanceOf(ProposalConflictError);

      expect(adopted).toMatchObject({
        proposalId: 'proposal-1',
        actionInput: { name: 'Suspicious PowerShell' },
      });
      expect(records.size).toBe(1);
    });

    it('refuses the release when a revision lands between its read and its mark', async () => {
      const { storage, records } = createVersionedStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);
      const waiting = await workflowsApi.getWorkflowExecution();
      // The gate is read after the proposal and before the mark is written,
      // which is the window a revision could otherwise slip through.
      workflowsApi.getWorkflowExecution.mockImplementationOnce(async () => {
        await service.revise({ id: 'proposal-1', comment: 'Added alerts' }, SPACE_ID, request);
        return waiting;
      });

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBeInstanceOf(
        ProposalConflictError
      );

      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
      expect(records.get('proposal-1')?.document.status).toBe('superseded');
    });
  });

  describe('findByWorkflowExecutionId', () => {
    it('returns the original proposal its gate execution created, within the space', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      const proposal = await service.findByWorkflowExecutionId(EXECUTION_ID, SPACE_ID);

      expect(proposal).toMatchObject({ id: 'proposal-1', workflowExecutionId: EXECUTION_ID });
      expect(proposal).not.toHaveProperty('ranks');
      expect(storage.search).toHaveBeenCalledWith(
        expect.objectContaining({
          size: 1,
          query: {
            bool: {
              filter: [
                { term: { workflowExecutionId: EXECUTION_ID } },
                { term: { spaceId: SPACE_ID } },
              ],
            },
          },
          sort: [{ createdAt: { order: 'asc' } }],
        })
      );
    });

    it('returns undefined before the create step ran, or for a blank id', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await expect(service.findByWorkflowExecutionId(EXECUTION_ID, SPACE_ID)).resolves.toBe(
        undefined
      );
      await expect(service.findByWorkflowExecutionId('', SPACE_ID)).resolves.toBe(undefined);
      expect(storage.search).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteByConversation', () => {
    const mockScroll = (
      esClient: ReturnType<typeof createService>['esClient'],
      {
        executionIds = [],
        keptRootIds = [],
      }: {
        executionIds?: Array<string | undefined>;
        keptRootIds?: Array<string | undefined>;
      } = {}
    ) => {
      esClient.helpers.scrollDocuments.mockImplementation(async function* ({
        _source: source,
      }: {
        _source: string[];
      }) {
        if (source.includes('rootProposalId')) {
          for (const rootProposalId of keptRootIds) {
            yield { rootProposalId };
          }
          return;
        }
        for (const workflowExecutionId of executionIds) {
          yield { workflowExecutionId };
        }
      } as never);
    };

    const mockKept = (
      esClient: ReturnType<typeof createService>['esClient'],
      supersededByIds: Record<string, string>,
      existingIds: string[]
    ) => {
      esClient.helpers.scrollSearch.mockImplementation(async function* () {
        yield {
          body: {
            hits: {
              hits: Object.entries(supersededByIds).map(([id, supersededBy]) => ({
                _id: id,
                _source: { supersededBy },
              })),
            },
          },
        };
      } as never);
      esClient.mget.mockImplementation((async ({ ids }: { ids: string[] }) => ({
        docs: ids.map((id) => ({
          _id: id,
          _index: PROPOSALS_INDEX_NAME,
          found: existingIds.includes(id),
        })),
      })) as never);
    };

    it('deletes only the undecided proposals of the conversation in the space', async () => {
      const { service, esClient } = createService(createStorage());
      mockScroll(esClient);

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(esClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          index: PROPOSALS_INDEX_NAME,
          query: {
            bool: {
              filter: [
                { term: { spaceId: SPACE_ID } },
                { term: { conversationId: 'conversation-1' } },
              ],
              must_not: [
                { exists: { field: 'decision' } },
                { exists: { field: 'gateReleasedAt' } },
                { terms: { rootProposalId: [] } },
              ],
            },
          },
        })
      );
    });

    it('looks up the chains of the conversation with an approval still resolving only', async () => {
      const { service, esClient } = createService(createStorage());
      mockScroll(esClient);

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(esClient.helpers.scrollDocuments).toHaveBeenCalledWith(
        expect.objectContaining({
          index: PROPOSALS_INDEX_NAME,
          _source: ['rootProposalId'],
          query: {
            bool: {
              filter: [
                { term: { spaceId: SPACE_ID } },
                { term: { conversationId: 'conversation-1' } },
                { exists: { field: 'gateReleasedAt' } },
              ],
              must_not: [{ exists: { field: 'decision' } }],
            },
          },
        })
      );
    });

    it('keeps every revision of a chain whose later revision is being approved (revise, approve, delete)', async () => {
      const { service, esClient } = createService(createStorage());
      // R1 was revised to R2 and R2's approval is resolving: only R2 carries `gateReleasedAt`,
      // but the gate and the resolver still look the chain up by R1.
      mockScroll(esClient, { keptRootIds: ['r1', 'r1', undefined, '', 'other-root'] });

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(esClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: expect.objectContaining({
              must_not: expect.arrayContaining([
                { terms: { rootProposalId: ['r1', 'other-root'] } },
              ]),
            }),
          },
        })
      );
    });

    it('looks up the gate executions of the pending proposals outside the kept chains only', async () => {
      const { service, esClient } = createService(createStorage());
      mockScroll(esClient, { keptRootIds: ['r1'] });

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(esClient.helpers.scrollDocuments).toHaveBeenCalledWith(
        expect.objectContaining({
          index: PROPOSALS_INDEX_NAME,
          _source: ['workflowExecutionId'],
          query: {
            bool: {
              filter: [
                { term: { spaceId: SPACE_ID } },
                { term: { conversationId: 'conversation-1' } },
                { term: { status: 'pending' } },
                { exists: { field: 'workflowExecutionId' } },
              ],
              must_not: [
                { exists: { field: 'gateReleasedAt' } },
                { terms: { rootProposalId: ['r1'] } },
              ],
            },
          },
        })
      );
    });

    it('cancels each distinct gate execution of the pending proposals', async () => {
      const { service, esClient, workflowsApi } = createService(createStorage());
      mockScroll(esClient, { executionIds: ['exec-1', 'exec-2', 'exec-1', undefined] });

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(workflowsApi.cancelWorkflowExecution).toHaveBeenCalledTimes(2);
      expect(workflowsApi.cancelWorkflowExecution).toHaveBeenCalledWith(
        'exec-1',
        SPACE_ID,
        request
      );
      expect(workflowsApi.cancelWorkflowExecution).toHaveBeenCalledWith(
        'exec-2',
        SPACE_ID,
        request
      );
    });

    it('waits for the gate cancellations to settle before deleting the proposals', async () => {
      const { service, esClient, workflowsApi } = createService(createStorage());
      mockScroll(esClient, { executionIds: ['exec-1'] });
      let finishCancellation: () => void = () => {};
      workflowsApi.cancelWorkflowExecution.mockReturnValue(
        new Promise<void>((resolve) => {
          finishCancellation = resolve;
        }) as never
      );

      const deletion = service.deleteByConversation('conversation-1', SPACE_ID, request);
      await new Promise((resolve) => setImmediate(resolve));

      expect(workflowsApi.cancelWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(esClient.deleteByQuery).not.toHaveBeenCalled();

      finishCancellation();
      await deletion;

      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    });

    it('still deletes the proposals when a gate execution cannot be cancelled', async () => {
      const { service, esClient, workflowsApi, logger } = createService(createStorage());
      mockScroll(esClient, { executionIds: ['exec-1'] });
      workflowsApi.cancelWorkflowExecution.mockRejectedValue(new Error('boom'));

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('exec-1'));
      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    });

    it('still deletes the proposals when the gate executions cannot be looked up', async () => {
      const { service, esClient, workflowsApi } = createService(createStorage());
      esClient.helpers.scrollDocuments.mockImplementation(async function* ({
        _source: source,
      }: {
        _source: string[];
      }) {
        if (source.includes('workflowExecutionId')) {
          throw new Error('boom');
        }
      } as never);

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(workflowsApi.cancelWorkflowExecution).not.toHaveBeenCalled();
      expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    });

    it('neither cancels nor deletes anything when the resolving chains cannot be looked up', async () => {
      const { service, esClient, workflowsApi } = createService(createStorage());
      esClient.helpers.scrollDocuments.mockImplementation(async function* () {
        throw new Error('boom');
      } as never);

      await expect(
        service.deleteByConversation('conversation-1', SPACE_ID, request)
      ).rejects.toThrow('boom');

      expect(workflowsApi.cancelWorkflowExecution).not.toHaveBeenCalled();
      expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    });

    it('warns when some proposals could not be deleted', async () => {
      const { service, esClient, logger } = createService(createStorage());
      mockScroll(esClient);
      esClient.deleteByQuery.mockResolvedValue({ failures: [{}, {}] } as never);

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('2 proposal(s)'));
    });

    it('clears supersededBy on kept proposals whose chain has no surviving successor (retry, delete)', async () => {
      const { service, esClient } = createService(createStorage());
      mockScroll(esClient);
      mockKept(esClient, { 'failed-1': 'deleted-retry', 'failed-2': 'live-retry' }, ['live-retry']);

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(esClient.helpers.scrollSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                { term: { spaceId: SPACE_ID } },
                { term: { conversationId: 'conversation-1' } },
                { exists: { field: 'supersededBy' } },
              ],
            },
          },
        })
      );
      expect(esClient.updateByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          index: PROPOSALS_INDEX_NAME,
          query: {
            bool: {
              filter: [{ term: { spaceId: SPACE_ID } }, { ids: { values: ['failed-1'] } }],
            },
          },
          script: expect.objectContaining({ source: "ctx._source.remove('supersededBy')" }),
        })
      );
    });

    it('repoints supersededBy to the surviving revision of a deleted retry (retry, revise, approve, delete)', async () => {
      const { service, esClient } = createService(createStorage());
      mockScroll(esClient);
      // failed-1 was retried as retry-1, which was revised to revision-1 and approved: retry-1 is
      // undecided and deleted, revision-1 and failed-1 are kept.
      mockKept(
        esClient,
        { 'failed-1': 'retry-1', 'retry-1': 'revision-1', 'failed-2': 'deleted-retry' },
        ['revision-1']
      );

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(esClient.updateByQuery).toHaveBeenCalledTimes(2);
      expect(esClient.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [{ term: { spaceId: SPACE_ID } }, { ids: { values: ['failed-1'] } }],
            },
          },
          script: expect.objectContaining({
            source: 'ctx._source.supersededBy = params.successorId',
            params: { successorId: 'revision-1' },
          }),
        })
      );
      expect(esClient.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [{ term: { spaceId: SPACE_ID } }, { ids: { values: ['failed-2'] } }],
            },
          },
          script: expect.objectContaining({ source: "ctx._source.remove('supersededBy')" }),
        })
      );
    });

    it('clears supersededBy when every later revision of the chain was deleted', async () => {
      const { service, esClient } = createService(createStorage());
      mockScroll(esClient);
      mockKept(esClient, { 'failed-1': 'retry-1', 'retry-1': 'revision-1' }, []);

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(esClient.updateByQuery).toHaveBeenCalledTimes(1);
      expect(esClient.updateByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                { term: { spaceId: SPACE_ID } },
                { ids: { values: ['failed-1', 'retry-1'] } },
              ],
            },
          },
          script: expect.objectContaining({ source: "ctx._source.remove('supersededBy')" }),
        })
      );
    });

    it('does not loop on a cyclic supersededBy chain', async () => {
      const { service, esClient } = createService(createStorage());
      mockScroll(esClient);
      mockKept(esClient, { a: 'b', b: 'a' }, []);

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      expect(esClient.updateByQuery).toHaveBeenCalledTimes(1);
    });

    it('looks for deleted successors only after the delete', async () => {
      const { service, esClient } = createService(createStorage());
      mockScroll(esClient);
      mockKept(esClient, { 'failed-1': 'deleted-retry' }, []);

      await service.deleteByConversation('conversation-1', SPACE_ID, request);

      const [deleteOrder] = esClient.deleteByQuery.mock.invocationCallOrder;
      const [lookupOrder] = esClient.mget.mock.invocationCallOrder;
      expect(lookupOrder).toBeGreaterThan(deleteOrder);
    });

    it('warns instead of failing when the successors cannot be cleared', async () => {
      const { service, esClient, logger } = createService(createStorage());
      mockScroll(esClient);
      esClient.helpers.scrollSearch.mockImplementation(async function* () {
        throw new Error('boom');
      } as never);

      await expect(
        service.deleteByConversation('conversation-1', SPACE_ID, request)
      ).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('successors'));
      expect(esClient.updateByQuery).not.toHaveBeenCalled();
    });
  });

  describe('countPendingByConversationIds', () => {
    it('counts pending, unexpired proposals per conversation in one aggregation', async () => {
      const storage = createStorage();
      storage.search.mockResolvedValue({
        hits: { hits: [] },
        aggregations: {
          by_conversation: {
            buckets: [
              { key: 'conv-1', doc_count: 2 },
              { key: 'conv-2', doc_count: 1 },
            ],
          },
        },
      });
      const { service } = createService(storage);

      const counts = await service.countPendingByConversationIds(
        ['conv-1', 'conv-2', 'conv-1', ''],
        SPACE_ID
      );

      expect([...counts.entries()]).toEqual([
        ['conv-1', 2],
        ['conv-2', 1],
      ]);
      const [searchRequest] = storage.search.mock.calls[0];
      expect(searchRequest).toMatchObject({
        size: 0,
        aggs: { by_conversation: { terms: { field: 'conversationId', size: 2 } } },
      });
      expect(searchRequest.query.bool.filter).toEqual(
        expect.arrayContaining([
          { term: { spaceId: SPACE_ID } },
          { term: { status: 'pending' } },
          { terms: { conversationId: ['conv-1', 'conv-2'] } },
          expect.objectContaining({
            bool: expect.objectContaining({
              should: expect.arrayContaining([{ range: { expiresAt: { gt: 'now' } } }]),
            }),
          }),
        ])
      );
    });

    it('does not search without conversation ids', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await expect(service.countPendingByConversationIds([], SPACE_ID)).resolves.toEqual(new Map());
      expect(storage.search).not.toHaveBeenCalled();
    });
  });

  describe('countByConversation', () => {
    it('counts the matching proposals per conversation in one aggregation', async () => {
      const storage = createStorage();
      storage.search.mockResolvedValue({
        hits: { hits: [] },
        aggregations: {
          by_conversation: {
            buckets: [
              { key: 'conv-1', doc_count: 3 },
              { key: 'conv-2', doc_count: 1 },
            ],
          },
        },
      });
      const { service } = createService(storage);

      const counts = await service.countByConversation(
        {
          status: 'pending',
          origin: 'alertzero',
          categories: ['respond', 'investigate'],
          excludeSuperseded: true,
          excludeExpired: false,
        },
        SPACE_ID,
        500
      );

      expect([...counts.entries()]).toEqual([
        ['conv-1', 3],
        ['conv-2', 1],
      ]);
      const [searchRequest] = storage.search.mock.calls[0];
      expect(searchRequest).toMatchObject({
        size: 0,
        aggs: { by_conversation: { terms: { field: 'conversationId', size: 500 } } },
      });
      expect(searchRequest.query.bool.filter).toEqual(
        expect.arrayContaining([
          { term: { spaceId: SPACE_ID } },
          { term: { status: 'pending' } },
          { term: { origin: 'alertzero' } },
          { terms: { category: ['respond', 'investigate'] } },
        ])
      );
    });

    it('filters by any of the given statuses', async () => {
      const storage = createStorage();
      storage.search.mockResolvedValue({
        hits: { hits: [] },
        aggregations: { by_conversation: { buckets: [] } },
      });
      const { service } = createService(storage);

      await service.countByConversation(
        {
          statuses: ['pending', 'executing'],
          excludeSuperseded: true,
          excludeExpired: false,
        },
        SPACE_ID,
        10
      );

      const [searchRequest] = storage.search.mock.calls[0];
      expect(searchRequest.query.bool.filter).toEqual(
        expect.arrayContaining([{ terms: { status: ['pending', 'executing'] } }])
      );
    });
  });

  describe('getLatestRevision', () => {
    it('rejects an id nothing is under with ProposalNotFoundError, which a caller reads as "free"', async () => {
      // Hunt picks the id a proposal is created under by asking each generation of a subject
      // whether anything is there, and treats exactly this error as "no": anything else fails closed.
      const { service } = createService(createStorage());

      await expect(service.getLatestRevision('nothing-here', SPACE_ID)).rejects.toBeInstanceOf(
        ProposalNotFoundError
      );
    });

    it('does not find a proposal that is in another space', async () => {
      // The read is filtered to the caller's space, so another space's proposal under the same id
      // does not hold a subject here.
      const storage = createStorage();
      storage.search.mockImplementation(
        async ({ query }: { query: { bool: { filter: Array<Record<string, any>> } } }) => {
          const space = query.bool.filter.find(
            (clause) => 'term' in clause && 'spaceId' in clause.term
          );
          return space?.term.spaceId === 'other-space'
            ? {
                hits: {
                  hits: [searchHit(baseDocument({ spaceId: 'other-space' }))],
                  total: { value: 1 },
                },
              }
            : { hits: { hits: [], total: { value: 0 } } };
        }
      );
      const { service } = createService(storage);

      await expect(service.getLatestRevision('proposal-1', SPACE_ID)).rejects.toBeInstanceOf(
        ProposalNotFoundError
      );
    });

    it('returns the proposal itself when it is the live revision', async () => {
      const storage = createStorage(baseDocument({ rootProposalId: 'proposal-1', revision: 1 }));
      const { service } = createService(storage);

      const result = await service.getLatestRevision('proposal-1', SPACE_ID);

      expect(result).toEqual({
        proposalId: 'proposal-1',
        revision: 1,
        status: 'pending',
        decision: undefined,
        actionInput: { name: 'Suspicious PowerShell' },
      });
    });

    it('resolves to the current live revision when asked about an older, superseded one', async () => {
      // The hit's document determines the "live" answer regardless of which id in
      // the chain was asked about — this is what makes the query O(1).
      const rootDocument = baseDocument({
        rootProposalId: 'proposal-1',
        supersededBy: 'proposal-2',
      });
      const liveDocument = baseDocument({
        rootProposalId: 'proposal-1',
        supersedes: 'proposal-1',
        revision: 2,
        status: 'pending',
        // Deliberately different from the root's: a caller resolving the head has to
        // run these parameters, not the ones the analyst revised away.
        actionInput: { name: 'Revised PowerShell' },
      });
      const storage = createStorage(rootDocument);
      // Dispatch on the query, not call order, so the asked-about row and the head
      // are genuinely different documents: answering both with the head would let a
      // read of the wrong document pass unnoticed.
      storage.search.mockImplementation(async (searchRequest: { query?: unknown }) => {
        const filter =
          (
            searchRequest.query as
              | {
                  bool?: {
                    filter?: Array<{ term?: Record<string, unknown>; ids?: { values: string[] } }>;
                  };
                }
              | undefined
          )?.bool?.filter ?? [];
        const asksForRoot = filter.some((clause) => clause.term?.rootProposalId !== undefined);
        const askedForId = filter.find((clause) => clause.ids !== undefined)?.ids?.values[0];

        if (asksForRoot) {
          return { hits: { hits: [searchHit(liveDocument, 'proposal-2')], total: { value: 1 } } };
        }
        return askedForId === 'proposal-2'
          ? { hits: { hits: [searchHit(liveDocument, 'proposal-2')], total: { value: 1 } } }
          : { hits: { hits: [searchHit(rootDocument, 'proposal-1')], total: { value: 1 } } };
      });
      const { service } = createService(storage);

      const result = await service.getLatestRevision('proposal-1', SPACE_ID);

      expect(result).toEqual({
        proposalId: 'proposal-2',
        revision: 2,
        status: 'pending',
        decision: undefined,
        actionInput: { name: 'Revised PowerShell' },
      });
      expect(storage.search).toHaveBeenCalledTimes(2);
      expect(storage.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({
              filter: expect.arrayContaining([{ term: { rootProposalId: 'proposal-1' } }]),
              must_not: [{ exists: { field: 'supersededBy' } }],
            }),
          }),
        })
      );
    });

    it('falls back to the asked-about proposal if the chain query finds no live revision', async () => {
      const document = baseDocument({ rootProposalId: 'proposal-1', revision: 1 });
      const storage = createStorage(document);
      // First call is the internal load(); second is the chain query — only
      // the chain query should come back empty, otherwise this is testing a
      // different failure (load() itself finding nothing).
      storage.search
        .mockResolvedValueOnce({
          hits: { hits: [searchHit(document, 'proposal-1')], total: { value: 1 } },
        })
        .mockResolvedValueOnce({ hits: { hits: [], total: { value: 0 } } });
      const { service } = createService(storage);

      const result = await service.getLatestRevision('proposal-1', SPACE_ID);

      expect(result).toEqual({
        proposalId: 'proposal-1',
        revision: 1,
        status: 'pending',
        decision: undefined,
        actionInput: { name: 'Suspicious PowerShell' },
      });
    });
  });

  describe('getLatestRevisions', () => {
    it('should read every chain in one search, scoped to the space and to live revisions', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.getLatestRevisions(['root-1', 'root-2', 'root-1', ' '], SPACE_ID);

      expect(storage.search).toHaveBeenCalledTimes(1);
      const [[searchRequest]] = storage.search.mock.calls;
      expect(searchRequest).toMatchObject({
        track_total_hits: true,
        size: 10_000,
        allow_partial_search_results: false,
      });
      expect(searchRequest.query.bool.filter).toEqual(
        expect.arrayContaining([
          { term: { spaceId: SPACE_ID } },
          { bool: { must_not: { exists: { field: 'supersededBy' } } } },
          { terms: { rootProposalId: ['root-1', 'root-2'] } },
        ])
      );
    });

    it('should not filter on the deadline unless asked', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.getLatestRevisions(['root-1'], SPACE_ID);

      const [[searchRequest]] = storage.search.mock.calls;
      expect(JSON.stringify(searchRequest.query.bool.filter)).not.toContain('expiresAt');
    });

    it('should key each live revision by its root and leave out roots with no match', async () => {
      const storage = createStorage();
      storage.search.mockResolvedValue({
        hits: {
          hits: [
            searchHit(
              baseDocument({ rootProposalId: 'root-1', supersedes: 'root-1', revision: 2 }),
              'root-1-revision-2'
            ),
            searchHit(baseDocument({ rootProposalId: 'root-2' }), 'root-2'),
          ],
          total: { value: 2 },
        },
      });
      const { service } = createService(storage);

      const heads = await service.getLatestRevisions(['root-1', 'root-2', 'root-3'], SPACE_ID);

      expect([...heads.keys()]).toEqual(['root-1', 'root-2']);
      expect(heads.get('root-1')).toMatchObject({ id: 'root-1-revision-2', revision: 2 });
      expect(heads.get('root-1')).not.toHaveProperty('ranks');
    });

    it('should keep the released revision when a chain has two live rows', async () => {
      const storage = createStorage();
      // In the order the query sorts them: the released row first.
      storage.search.mockResolvedValue({
        hits: {
          hits: [
            searchHit(
              baseDocument({
                rootProposalId: 'root-1',
                gateReleasedAt: '2026-09-01T00:05:00.000Z',
              }),
              'root-1'
            ),
            searchHit(
              baseDocument({ rootProposalId: 'root-1', supersedes: 'root-1', revision: 2 }),
              'root-1-revision-2'
            ),
          ],
          total: { value: 2 },
        },
      });
      const { service } = createService(storage);

      const heads = await service.getLatestRevisions(['root-1'], SPACE_ID);

      expect(heads.get('root-1')?.id).toBe('root-1');
      const [[searchRequest]] = storage.search.mock.calls;
      expect(searchRequest.sort).toEqual([
        { gateReleasedAt: { order: 'desc', missing: '_last', unmapped_type: 'date' } },
        { revision: { order: 'desc' } },
      ]);
    });

    it('should not search when no root id is given', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await expect(service.getLatestRevisions(['', '  '], SPACE_ID)).resolves.toEqual(new Map());
      expect(storage.search).not.toHaveBeenCalled();
    });

    it('should combine the root ids with the origin and expiry filters', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.getLatestRevisions(['root-1'], SPACE_ID, {
        origin: 'alertzero',
        excludeExpired: true,
      });

      const [[searchRequest]] = storage.search.mock.calls;
      expect(searchRequest.query.bool.filter).toEqual(
        expect.arrayContaining([
          { term: { origin: 'alertzero' } },
          { terms: { rootProposalId: ['root-1'] } },
          expect.objectContaining({
            bool: expect.objectContaining({
              should: expect.arrayContaining([{ range: { expiresAt: { gt: 'now' } } }]),
            }),
          }),
        ])
      );
    });

    it('should throw rather than return a partial answer when the search matched more than it returned', async () => {
      const storage = createStorage();
      storage.search.mockResolvedValue({
        hits: {
          hits: [searchHit(baseDocument({ rootProposalId: 'root-1' }), 'root-1')],
          total: { value: 10_001 },
        },
      });
      const { service } = createService(storage);

      await expect(service.getLatestRevisions(['root-1'], SPACE_ID)).rejects.toBeInstanceOf(
        ProposalLookupTruncatedError
      );
    });

    it('should read up to 10,000 distinct root ids in one search and refuse more without searching', async () => {
      const storage = createStorage();
      const { service } = createService(storage);
      const rootIds = Array.from({ length: 10_000 }, (_, i) => `root-${i}`);

      // A duplicate and a blank do not count towards the limit.
      await service.getLatestRevisions([...rootIds, 'root-0', ''], SPACE_ID);
      const [[searchRequest]] = storage.search.mock.calls;
      expect(searchRequest.query.bool.filter).toEqual(
        expect.arrayContaining([{ terms: { rootProposalId: rootIds } }])
      );

      await expect(
        service.getLatestRevisions([...rootIds, 'root-10000'], SPACE_ID)
      ).rejects.toBeInstanceOf(ProposalLookupTruncatedError);
      expect(storage.search).toHaveBeenCalledTimes(1);
    });
  });

  describe('resolveActionMetadata', () => {
    it('should ignore metadata that does not match the schema', async () => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow.mockResolvedValue({
        // `name` is required; `category` is any keyword, so it cannot be the
        // thing that fails here.
        definition: { consts: { actionMetadata: { category: 'tune' } } },
      });
      const { service } = createService(storage, workflowsApi);

      await expect(
        service.resolveActionMetadata('system-alertzero-action-create-rule', SPACE_ID, request)
      ).resolves.toBeUndefined();
    });

    it('should not fail when the workflows API is unavailable', async () => {
      const storage = createStorage();
      const { service } = createService(storage, null);

      await expect(
        service.resolveActionMetadata('system-alertzero-action-create-rule', SPACE_ID, request)
      ).resolves.toBeUndefined();
    });
  });

  describe('list', () => {
    it('should filter by space, status and conversation', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(
        listQuery({ status: 'pending', conversationId: 'conv-1' }),
        SPACE_ID,
        request
      );

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.query.bool.filter).toEqual(
        expect.arrayContaining([
          { term: { spaceId: SPACE_ID } },
          { term: { status: 'pending' } },
          { term: { conversationId: 'conv-1' } },
        ])
      );
    });

    // The only thing keeping another producer's proposals out of a solution's
    // queue, and the callers that rely on it assert against a mocked `list` —
    // so nothing else checks that the filter reaches Elasticsearch at all.
    it('should filter by origin, which is what scopes a queue to its producer', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery({ origin: 'alertzero' }), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.query.bool.filter).toEqual(
        expect.arrayContaining([{ term: { origin: 'alertzero' } }])
      );
    });

    it('should restrict to a set of conversations for in-process callers', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(
        { ...listQuery(), conversationIds: ['conv-1', 'conv-2'] },
        SPACE_ID,
        request
      );

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.query.bool.filter).toEqual(
        expect.arrayContaining([{ terms: { conversationId: ['conv-1', 'conv-2'] } }])
      );
    });

    it('should order by rank in Elasticsearch rather than after the fetch', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery(), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      // The keyword enums sort alphabetically, so the queue's order comes from
      // the numeric ranks written at creation.
      expect(searchArgs.sort).toEqual([
        { 'ranks.impact': { order: 'asc' } },
        { 'ranks.confidence': { order: 'asc' } },
        { expiresAt: { order: 'asc', missing: '_last' } },
        { createdAt: { order: 'desc' } },
      ]);
    });

    it('should page in Elasticsearch, so the queue is not capped at a single fetch', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery({ size: 25, from: 50 }), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.size).toBe(25);
      expect(searchArgs.from).toBe(50);
      expect(searchArgs.track_total_hits).toBe(true);
    });

    it('should keep proposals with no deadline when excluding expired ones', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery({ excludeExpired: true }), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      // A proposal without a deadline never expires, so it has to survive.
      expect(searchArgs.query.bool.filter).toEqual(
        expect.arrayContaining([
          {
            bool: {
              should: [
                { bool: { must_not: { exists: { field: 'expiresAt' } } } },
                { range: { expiresAt: { gt: 'now' } } },
              ],
              minimum_should_match: 1,
            },
          },
        ])
      );
    });

    it('should not filter on expiry by default', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery(), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(JSON.stringify(searchArgs.query.bool.filter)).not.toContain('expiresAt');
    });

    it('should express awaiting a decision as the pending status alone', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery({ status: 'pending' }), SPACE_ID, request);

      // `pending` is only ever valid while undecided, so no separate
      // decision-absence clause is needed to say "awaiting".
      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.query.bool.filter).toEqual(
        expect.arrayContaining([{ term: { status: 'pending' } }])
      );
      expect(JSON.stringify(searchArgs.query.bool.filter)).not.toContain('decision');
    });

    it('should filter by decision when one is requested', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery({ decision: 'dismissed' }), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.query.bool.filter).toEqual(
        expect.arrayContaining([{ term: { decision: 'dismissed' } }])
      );
    });

    it('should drop superseded proposals so a retried chain shows only its head', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery({ excludeSuperseded: true }), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.query.bool.filter).toEqual(
        expect.arrayContaining([{ bool: { must_not: { exists: { field: 'supersededBy' } } } }])
      );
    });

    it('should order a conversation history newest first, telling an action from its new action (retry) apart', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery({ order: 'newest' }), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.sort).toEqual([
        { createdAt: { order: 'desc' } },
        { rootProposalId: { order: 'asc' } },
        { revision: { order: 'asc' } },
        { supersededBy: { order: 'asc', missing: '_first' } },
      ]);
    });

    describe('action metadata', () => {
      const listTwoActions = () => {
        const storage = createStorage();
        storage.search.mockResolvedValue({
          hits: {
            hits: [
              searchHit(baseDocument({ actionWorkflowId: 'action-a' }), 'proposal-1'),
              // A closed proposal still costs a lookup, because the page holds it.
              searchHit(
                baseDocument({
                  actionWorkflowId: 'action-b',
                  status: 'no_action',
                  decision: 'dismissed',
                }),
                'proposal-2'
              ),
            ],
            total: { value: 2 },
          },
        });
        const { service, workflowsApi } = createService(storage);
        workflowsApi.getWorkflow.mockResolvedValue({
          definition: {
            consts: {
              actionMetadata: {
                name: 'Create rule',
                category: 'tune',
                approvalPolicy: 'autonomy-dependent',
              },
            },
          },
        });
        return { service, workflowsApi };
      };

      it('should look up the workflow of each distinct action on the page', async () => {
        const { service, workflowsApi } = listTwoActions();

        const { proposals } = await service.list(listQuery(), SPACE_ID, request);

        expect(workflowsApi.getWorkflow).toHaveBeenCalledTimes(2);
        expect(proposals.map(({ action }) => action?.name)).toEqual(['Create rule', 'Create rule']);
      });

      it('should skip the action lookups when the caller asks for the state only', async () => {
        const { service, workflowsApi } = listTwoActions();

        const { proposals, total } = await service.list(
          listQuery({ includeActionMetadata: false }),
          SPACE_ID,
          request
        );

        expect(workflowsApi.getWorkflow).not.toHaveBeenCalled();
        expect(proposals.map(({ id, status, action }) => ({ id, status, action }))).toEqual([
          { id: 'proposal-1', status: 'pending', action: undefined },
          { id: 'proposal-2', status: 'no_action', action: undefined },
        ]);
        expect(total).toBe(2);
      });
    });

    it('should keep ranking by priority unless a newest-first order is asked for', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery(), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.sort[0]).toEqual({ [IMPACT_RANK_FIELD]: { order: 'asc' } });
    });

    it('should bound the closed queue to the requested recency window', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery({ decidedWithinHours: 72 }), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(searchArgs.query.bool.filter).toEqual(
        expect.arrayContaining([{ range: { decidedAt: { gte: 'now-72h' } } }])
      );
    });

    it('should not bound on decidedAt when no window is requested', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery(), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      expect(JSON.stringify(searchArgs.query.bool.filter)).not.toContain('decidedAt');
    });

    it('should not filter on decision or supersession by default', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      await service.list(listQuery(), SPACE_ID, request);

      const [[searchArgs]] = storage.search.mock.calls;
      const filter = JSON.stringify(searchArgs.query.bool.filter);
      expect(filter).not.toContain('decision');
      expect(filter).not.toContain('supersededBy');
    });

    it('should not leak the storage-only sort ranks into the response', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      const { proposals } = await service.list(listQuery(), SPACE_ID, request);

      expect(proposals[0]).not.toHaveProperty('ranks');
    });

    it('fetches action metadata only once for proposals sharing an actionWorkflowId', async () => {
      const doc = baseDocument({ actionWorkflowId: 'shared-action' });
      const storage = {
        ...createStorage(doc),
        search: jest.fn().mockResolvedValue({
          hits: {
            hits: [searchHit(doc, 'p1'), searchHit(doc, 'p2'), searchHit(doc, 'p3')],
            total: { value: 3 },
          },
        }),
      } as unknown as ReturnType<typeof createStorage>;
      const workflowsApi = createWorkflowsApi();
      const { service } = createService(storage, workflowsApi);

      await service.list(listQuery(), SPACE_ID, request);

      expect(workflowsApi.getWorkflow).toHaveBeenCalledTimes(1);
    });
  });

  describe('settling orphaned proposals on read', () => {
    const gateStatus = (status: ExecutionStatus, id = EXECUTION_ID) => [
      { id, workflowId: 'system-create-proposal', status },
    ];

    it('should settle a pending proposal as expired when its gate execution was cancelled', async () => {
      const storage = createStorage(baseDocument({ expiresAt: '2099-01-01T00:00:00.000Z' }));
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.CANCELLED)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(workflowsApi.getWorkflowExecutionStatuses).toHaveBeenCalledWith(
        [EXECUTION_ID],
        SPACE_ID,
        { request }
      );
      expect(proposal.status).toBe('expired');
      expect(proposal.executionError).toBe(
        'The gate execution ended as cancelled before it settled the proposal.'
      );
      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ status: 'expired', decidedAt: expect.any(String) }),
        })
      );
    });

    it('should settle an executing proposal as failed when its gate execution timed out', async () => {
      const storage = createStorage(
        baseDocument({ status: 'executing', decision: 'approved', expiresAt: PAST_DEADLINE })
      );
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.TIMED_OUT)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      // An executing action runs past the deadline, so only the ended gate settles it.
      expect(proposal.status).toBe('failed');
      expect(proposal.decision).toBe('approved');
      expect(proposal.executionError).toContain('timed_out');
    });

    it('should wait for the next refresh when settling a proposal a person approved', async () => {
      const storage = createStorage(
        baseDocument({
          status: 'executing',
          decision: 'approved',
          decisionMode: 'manual',
          expiresAt: PAST_DEADLINE,
        })
      );
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.TIMED_OUT)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal.status).toBe('failed');
      const [[indexArgs]] = storage.index.mock.calls;
      expect(indexArgs.refresh).toBeUndefined();
    });

    it('should leave a proposal untouched when its gate is still waiting', async () => {
      const storage = createStorage(baseDocument());
      const { service } = createService(storage);

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal.status).toBe('pending');
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should leave a pending proposal to its live gate when its deadline has passed', async () => {
      // A decision released just before the deadline may still be on its way to
      // the gate; settling now would make the gate's own write conflict.
      const storage = createStorage(baseDocument({ expiresAt: PAST_DEADLINE }));
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.RUNNING)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(workflowsApi.getWorkflowExecutionStatuses).toHaveBeenCalled();
      expect(proposal.status).toBe('pending');
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should leave an executing proposal untouched past its deadline while its gate runs', async () => {
      const storage = createStorage(
        baseDocument({ status: 'executing', decision: 'approved', expiresAt: PAST_DEADLINE })
      );
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.RUNNING)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal.status).toBe('executing');
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should leave a proposal untouched when its gate execution is missing or unreadable', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue([]);

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal.status).toBe('pending');
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('should not read the gate of a proposal that has already settled', async () => {
      const storage = createStorage(baseDocument({ status: 'succeeded', decision: 'approved' }));
      const { service, workflowsApi } = createService(storage);

      await service.get('proposal-1', SPACE_ID, request);

      expect(workflowsApi.getWorkflowExecutionStatuses).not.toHaveBeenCalled();
    });

    it('should not read the gate of a superseded proposal', async () => {
      const storage = createStorage(baseDocument({ supersededBy: 'proposal-2' }));
      const { service, workflowsApi } = createService(storage);

      await service.get('proposal-1', SPACE_ID, request);

      expect(workflowsApi.getWorkflowExecutionStatuses).not.toHaveBeenCalled();
    });

    it('should return the proposal as read when its gate executions cannot be read', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi, logger } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockRejectedValue(new Error('index unavailable'));

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal.status).toBe('pending');
      expect(storage.index).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('index unavailable'));
    });

    it('should return the proposal as read when another actor moved it first', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi, logger } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.CANCELLED)
      );
      storage.index.mockRejectedValue(
        Object.assign(new Error('version conflict'), { statusCode: 409 })
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal.status).toBe('pending');
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('moved before'));
      expect(logger.warn).not.toHaveBeenCalled();
    });

    // `update` accepts the same terminal status twice, so without the fresh check the
    // settle would replace the error the gate recorded with its own generic one.
    it.each([
      {
        read: 'executing',
        readDocument: baseDocument({ status: 'executing', decision: 'approved' }),
        storedDocument: baseDocument({
          status: 'failed',
          decision: 'approved',
          executionError: 'Action workflow failed: rule not found',
        }),
        endedAs: ExecutionStatus.FAILED,
      },
      {
        read: 'pending',
        readDocument: baseDocument(),
        storedDocument: baseDocument({
          status: 'expired',
          executionError: 'Step await_decision timed out',
        }),
        endedAs: ExecutionStatus.COMPLETED,
      },
    ])(
      'should keep the outcome the gate recorded when it settled the $read proposal first',
      async ({ readDocument, storedDocument, endedAs }) => {
        const storage = createStorage(storedDocument);
        storage.search.mockResolvedValueOnce({
          hits: { hits: [searchHit(readDocument)], total: { value: 1 } },
        });
        const { service, workflowsApi } = createService(storage);
        workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(gateStatus(endedAs));

        const proposal = await service.get('proposal-1', SPACE_ID, request);

        expect(storage.index).not.toHaveBeenCalled();
        expect(proposal).toMatchObject({
          status: storedDocument.status,
          executionError: storedDocument.executionError,
        });
      }
    );

    it('should settle as failed when the proposal was approved after it was read', async () => {
      const storage = createStorage(baseDocument({ status: 'executing', decision: 'approved' }));
      storage.search.mockResolvedValueOnce({
        hits: { hits: [searchHit(baseDocument())], total: { value: 1 } },
      });
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.CANCELLED)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal).toMatchObject({ status: 'failed', decision: 'approved' });
      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: expect.objectContaining({ status: 'failed' }) })
      );
    });

    it('should audit the end of an action a read settled, against no user', async () => {
      const storage = createStorage(
        baseDocument({
          status: 'executing',
          decision: 'approved',
          decidedBy: analyst('analyst'),
          decisionMode: 'manual',
          expiresAt: PAST_DEADLINE,
        })
      );
      const audit = createAudit();
      const { service, workflowsApi } = createService(storage, undefined, audit);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.TIMED_OUT)
      );

      await service.get('proposal-1', SPACE_ID, request);

      // Whoever's read found the dead gate did not end the action, so the
      // event lands in no user's trail.
      expect(audit.asScoped).not.toHaveBeenCalled();
      expect(audit.withoutRequest.log).toHaveBeenCalledTimes(1);
      expect(audit.events()[0]).toMatchObject({
        event: { action: 'proposal_action_end', outcome: 'failure' },
        // No request scopes this write, so the event has to carry the space itself.
        kibana: { space_id: SPACE_ID },
        labels: {
          action_workflow_id: 'system-alertzero-action-create-rule',
          ended_by: 'orphan_settle',
          // Who approved it is still on the record, so the end says so too.
          decided_by: 'analyst',
          decision_mode: 'manual',
        },
        error: { code: 'proposal_action_failed' },
      });
      expect(audit.events()[0].user).toBeUndefined();
    });

    it('should audit nothing when a read expires a proposal whose action never started', async () => {
      const storage = createStorage(baseDocument({ expiresAt: '2099-01-01T00:00:00.000Z' }));
      const audit = createAudit();
      const { service, workflowsApi } = createService(storage, undefined, audit);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.CANCELLED)
      );

      await service.get('proposal-1', SPACE_ID, request);

      expect(audit.events()).toEqual([]);
    });

    it('should read the gates of a whole page in one bulk read', async () => {
      const storage = createStorage();
      storage.search.mockResolvedValue({
        hits: {
          hits: [
            searchHit(baseDocument({ workflowExecutionId: 'exec-1' }), 'p1'),
            searchHit(baseDocument({ workflowExecutionId: 'exec-2' }), 'p2'),
            searchHit(
              baseDocument({
                status: 'succeeded',
                decision: 'approved',
                workflowExecutionId: 'exec-3',
              }),
              'p3'
            ),
          ],
          total: { value: 3 },
        },
      });
      const { service, workflowsApi } = createService(storage);

      await service.list(listQuery(), SPACE_ID, request);

      expect(workflowsApi.getWorkflowExecutionStatuses).toHaveBeenCalledTimes(1);
      expect(workflowsApi.getWorkflowExecutionStatuses).toHaveBeenCalledWith(
        ['exec-1', 'exec-2'],
        SPACE_ID,
        { request }
      );
    });

    it('should drop only the proposals settled on read from a status-filtered page and lower the total', async () => {
      const documents: Record<string, ProposalDocument> = {
        p1: baseDocument({ workflowExecutionId: 'exec-1' }),
        p2: baseDocument({ workflowExecutionId: 'exec-2' }),
        p3: baseDocument({ workflowExecutionId: 'exec-3' }),
      };
      const storage = createStorage();
      // The page search returns every row; the settle's own load asks for one id.
      storage.search.mockImplementation(async (searchRequest: any) => {
        const ids: string[] | undefined = searchRequest.query.bool.filter.find(
          (clause: { ids?: { values: string[] } }) => clause.ids
        )?.ids.values;
        const hits = Object.entries(documents)
          .filter(([id]) => ids === undefined || ids.includes(id))
          .map(([id, document]) => searchHit(document, id));
        return { hits: { hits, total: { value: hits.length } } };
      });
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue([
        ...gateStatus(ExecutionStatus.WAITING_FOR_INPUT, 'exec-1'),
        ...gateStatus(ExecutionStatus.CANCELLED, 'exec-2'),
        ...gateStatus(ExecutionStatus.WAITING_FOR_INPUT, 'exec-3'),
      ]);

      const { proposals, total } = await service.list(
        listQuery({ status: 'pending' }),
        SPACE_ID,
        request
      );

      expect(proposals.map(({ id }) => id)).toEqual(['p1', 'p3']);
      expect(total).toBe(2);
      expect(storage.index).toHaveBeenCalledTimes(1);
      expect(storage.index).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }));
    });

    it('should keep a proposal settled on read when no status was asked for', async () => {
      const storage = createStorage(baseDocument());
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        gateStatus(ExecutionStatus.CANCELLED)
      );

      const { proposals, total } = await service.list(listQuery(), SPACE_ID, request);

      expect(proposals).toEqual([expect.objectContaining({ id: 'proposal-1', status: 'expired' })]);
      expect(total).toBe(1);
    });
  });

  describe('chartsSummary', () => {
    /**
     * A 2h window at 30m granularity anchored to a fixed clock: five buckets at
     * 10:00, 10:30, 11:00, 11:30 and 12:00, the last one still open at 12:10.
     */
    const NOW = '2026-09-11T12:10:00.000Z';
    const WINDOW_START = Date.parse('2026-09-11T10:00:00.000Z');
    const BUCKET_MS = 30 * 60 * 1000;
    const chartsQuery = { windowHours: 2, bucketMinutes: 30 };

    /** Column order deliberately differs from the STATS order, to exercise by-name lookup. */
    const byCategory = (field: string, rows: Array<[string, number]>) => ({
      columns: [{ name: field }, { name: 'category' }],
      values: rows.map(([category, count]) => [count, category]),
    });

    const byIdxAndCategory = (field: string, rows: Array<[number, string, number]>) => ({
      columns: [{ name: field }, { name: 'idx' }, { name: 'category' }],
      values: rows.map(([idx, category, count]) => [count, idx, category]),
    });

    const scalar = (field: string, count: number) => ({
      columns: [{ name: field }],
      values: [[count]],
    });

    /** The four queries resolve in the order the service issues them. */
    const mockEsql = (
      storage: ReturnType<typeof createStorage>,
      {
        anchor,
        opens,
        closes,
        currentOpen,
      }: {
        anchor?: object;
        opens?: object;
        closes?: object;
        currentOpen?: object;
      }
    ) => {
      storage.esql
        .mockResolvedValueOnce(anchor ?? emptyEsql())
        .mockResolvedValueOnce(opens ?? emptyEsql())
        .mockResolvedValueOnce(closes ?? emptyEsql())
        .mockResolvedValueOnce(currentOpen ?? emptyEsql());
    };

    const issuedQueries = (storage: ReturnType<typeof createStorage>): string[] =>
      storage.esql.mock.calls.map(([args]) => args.pipeline.toRequest().query as string);

    /** Excludes the `currentOpen` scalar, which has neither a COALESCE(category) nor a LIMIT. */
    const bucketQueries = (storage: ReturnType<typeof createStorage>): string[] =>
      issuedQueries(storage).slice(0, 3);

    const esqlError = (type: string, reason: string) =>
      Object.assign(new Error(reason), { meta: { body: { error: { type, reason } } } });

    beforeEach(() => {
      jest.useFakeTimers({ now: new Date(NOW) });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should seed a running sum from the anchor and move it with opens and closes', async () => {
      const storage = createStorage();
      mockEsql(storage, {
        anchor: byCategory('anchor', [['contain', 2]]),
        opens: byIdxAndCategory('opens', [[1, 'contain', 3]]),
        closes: byIdxAndCategory('closes', [[3, 'contain', 1]]),
      });
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      // Bucket 3 holds the close and still counts it; the decrement lands in bucket 4.
      expect(buckets.map((b) => b.counts.contain)).toEqual([2, 5, 5, 5, 4]);
    });

    it('should include the current partial bucket', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(buckets).toHaveLength(5);
      expect(buckets.map((b) => b.timestamp)).toEqual(
        [0, 1, 2, 3, 4].map((i) => WINDOW_START + i * BUCKET_MS)
      );
    });

    it('should clamp at zero rather than report a negative count', async () => {
      const storage = createStorage();
      mockEsql(storage, { closes: byIdxAndCategory('closes', [[0, 'contain', 2]]) });
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(buckets.map((b) => b.counts.contain)).toEqual([0, 0, 0, 0, 0]);
    });

    // An expiry reaches the running sum through `closes`, keyed on COALESCE(decidedAt,
    // expiresAt), so it needs no stream of its own.
    it('should keep a proposal counted in the bucket it closed in, and drop it after', async () => {
      const storage = createStorage();
      mockEsql(storage, {
        anchor: byCategory('anchor', [['contain', 1]]),
        closes: byIdxAndCategory('closes', [[2, 'contain', 1]]),
      });
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(buckets.map((b) => b.counts.contain)).toEqual([1, 1, 1, 0, 0]);
    });

    // Netted +1 −1 = 0 under the old end-of-bucket snapshot, so it never appeared.
    it('should count a proposal that opened and closed within the same bucket', async () => {
      const storage = createStorage();
      mockEsql(storage, {
        opens: byIdxAndCategory('opens', [[2, 'contain', 1]]),
        closes: byIdxAndCategory('closes', [[2, 'contain', 1]]),
      });
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      // Normalised: a category carries no key until its first event.
      expect(buckets.map((b) => b.counts.contain ?? 0)).toEqual([0, 0, 1, 0, 0]);
    });

    it('should report what is open now, not what was open at any point, in the current bucket', async () => {
      const storage = createStorage();
      mockEsql(storage, {
        anchor: byCategory('anchor', [['contain', 1]]),
        closes: byIdxAndCategory('closes', [[4, 'contain', 1]]),
      });
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(buckets.map((b) => b.counts.contain)).toEqual([1, 1, 1, 1, 0]);
    });

    it('should not count a proposal that opened and closed within the current bucket', async () => {
      const storage = createStorage();
      mockEsql(storage, {
        opens: byIdxAndCategory('opens', [[4, 'contain', 1]]),
        closes: byIdxAndCategory('closes', [[4, 'contain', 1]]),
      });
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(buckets.map((b) => b.counts.contain ?? 0)).toEqual([0, 0, 0, 0, 0]);
    });

    it('should keep a category in the current bucket once it has closed down to zero', async () => {
      const storage = createStorage();
      mockEsql(storage, {
        anchor: byCategory('anchor', [['contain', 1]]),
        closes: byIdxAndCategory('closes', [[4, 'contain', 1]]),
      });
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(buckets[4].counts).toEqual({ contain: 0 });
    });

    it('should report currentOpen from the scalar query', async () => {
      const storage = createStorage();
      mockEsql(storage, { currentOpen: scalar('currentOpen', 7) });
      const { service } = createService(storage);

      const { currentOpen } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(currentOpen).toBe(7);
    });

    it('should report currentOpen as zero when the scalar query comes back empty', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      const { currentOpen } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(currentOpen).toBe(0);
    });

    // The header count sits directly above queues that filter on `origin`, so
    // an unscoped chart would contradict the rows beneath it the moment another
    // solution writes into the same space.
    it('should scope every query to the origin when one is given', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.chartsSummary({ ...chartsQuery, origin: 'alertzero' }, SPACE_ID);

      const queries = issuedQueries(storage);
      expect(queries).toHaveLength(4);
      for (const query of queries) {
        expect(query).toContain('origin == "alertzero"');
      }
    });

    it('should count every producer when no origin is given', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.chartsSummary(chartsQuery, SPACE_ID);

      for (const query of issuedQueries(storage)) {
        expect(query).not.toContain('origin ==');
      }
    });

    it('should count only pending, non-superseded proposals as currently open', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.chartsSummary(chartsQuery, SPACE_ID);

      const currentOpenQuery = issuedQueries(storage)[3];
      expect(currentOpenQuery).toContain('status == "pending"');
      expect(currentOpenQuery).toContain('supersededBy IS NULL');
    });

    /**
     * Openness is read from `status`, never from comparing a deadline to the clock.
     * A request-time predicate would erase an expired proposal from the buckets in
     * which it was genuinely open, so a past bucket would answer differently on
     * every refetch.
     */
    it('should not compare a deadline against the clock in any query', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.chartsSummary(chartsQuery, SPACE_ID);

      for (const query of issuedQueries(storage)) {
        expect(query).not.toMatch(/NOW\(\)/i);
      }
    });

    /**
     * The regression this guards: a superseded proposal has no `decidedAt` —
     * being revised is not a decision — and inherits its predecessor's
     * `expiresAt`, so without this term the anchor, opens and closes queries
     * all count it as still open alongside the revision that replaced it.
     */
    it('should exclude superseded proposals from every query', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.chartsSummary(chartsQuery, SPACE_ID);

      const queries = issuedQueries(storage);
      expect(queries).toHaveLength(4);
      for (const query of queries) {
        expect(query).toMatch(/supersededBy\s+IS\s+NULL/i);
      }
    });

    /**
     * The whole reason `expiries` is no longer a stream of its own: a decision and a
     * deadline are the same event, so one column expresses both close moments.
     */
    it('should close on decidedAt, falling back to expiresAt', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.chartsSummary(chartsQuery, SPACE_ID);

      const closes = issuedQueries(storage)[2];
      expect(closes).toContain('COALESCE(decidedAt, expiresAt)');
      expect(closes).toContain('status != "pending"');
    });

    it('should give action-less proposals a category so they are counted', async () => {
      const storage = createStorage();
      mockEsql(storage, { anchor: byCategory('anchor', [['uncategorized', 4]]) });
      const { service } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      for (const query of bucketQueries(storage)) {
        expect(query).toContain('COALESCE(category');
      }
      expect(buckets.at(-1)?.counts).toEqual({ uncategorized: 4 });
    });

    it('should ask for no more rows than Elasticsearch will return', async () => {
      const storage = createStorage();
      const { service } = createService(storage);

      await service.chartsSummary(chartsQuery, SPACE_ID);

      // A larger LIMIT is capped to the truncation max rather than honoured, so
      // asking for one only hides that the newest buckets were dropped.
      for (const query of bucketQueries(storage)) {
        const limit = Number(query.match(/LIMIT\s+(\d+)\s*$/)?.[1]);
        expect(limit).toBeLessThanOrEqual(10000);
      }
    });

    it('should warn when a query comes back at the truncation ceiling', async () => {
      const storage = createStorage();
      mockEsql(storage, {
        opens: {
          columns: [{ name: 'opens' }, { name: 'idx' }, { name: 'category' }],
          values: Array.from({ length: 10000 }, () => [1, 0, 'contain']),
        },
      });
      const { service, logger } = createService(storage);

      await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('truncation ceiling'));
    });

    it('should return zero buckets when the mapping has not caught up', async () => {
      const storage = createStorage();
      storage.esql.mockRejectedValue(
        esqlError('verification_exception', 'line 1:20: Unknown column [expiresAt]')
      );
      const { service, logger } = createService(storage);

      const { buckets } = await service.chartsSummary(chartsQuery, SPACE_ID);

      expect(buckets).toHaveLength(5);
      expect(buckets.every((b) => Object.keys(b.counts).length === 0)).toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('unknown column'));
    });

    /**
     * Swallowing these would render a flat line of zeroes with a 200, which reads
     * as a healthy empty dashboard rather than as the broken query it is.
     */
    it('should rethrow a verification error that is not an unknown column', async () => {
      const storage = createStorage();
      storage.esql.mockRejectedValue(
        esqlError('verification_exception', 'line 1:8: Unknown function [DATE_DIFFF]')
      );
      const { service } = createService(storage);

      await expect(service.chartsSummary(chartsQuery, SPACE_ID)).rejects.toThrow(
        'Unknown function'
      );
    });

    it('should rethrow an infrastructure error', async () => {
      const storage = createStorage();
      storage.esql.mockRejectedValue(
        esqlError('search_phase_execution_exception', 'all shards failed')
      );
      const { service } = createService(storage);

      await expect(service.chartsSummary(chartsQuery, SPACE_ID)).rejects.toThrow(
        'all shards failed'
      );
    });
  });
});

describe('ProposalsService.reopen', () => {
  const manual = (overrides: Partial<ProposalDocument> = {}) =>
    baseDocument({
      actionWorkflowId: undefined,
      actionInput: undefined,
      category: 'todo',
      origin: 'nightshift',
      gate: 'none',
      workflowExecutionId: undefined,
      decision: 'approved',
      status: 'no_action',
      decidedBy: analyst('ava'),
      ...overrides,
    });

  /** Serves documents by id, so a successor is readable as soon as it is written. */
  const createChainStorage = (original: ProposalDocument) => {
    const storage = createStorage();
    const documents = new Map<string, ProposalDocument>([['proposal-1', original]]);
    storage.search.mockImplementation(
      async ({ query }: { query: { bool: { filter: Array<{ ids?: { values: string[] } }> } } }) => {
        const id = query.bool.filter.find((clause) => clause.ids)?.ids?.values[0];
        const document = id === undefined ? undefined : documents.get(id);
        return { hits: { hits: document && id ? [searchHit(document, id)] : [] } };
      }
    );
    storage.index.mockImplementation(
      async ({ id, document }: { id: string; document: ProposalDocument }) => {
        documents.set(id, document);
        return { _id: id };
      }
    );
    storage.delete.mockImplementation(async ({ id }: { id: string }) => {
      documents.delete(id);
      return { acknowledged: true, result: 'deleted' };
    });
    return { storage, documents };
  };

  it('appends a gateless successor and links the two, without starting a workflow', async () => {
    const { storage, documents } = createChainStorage(manual());
    const { service, workflowsApi, attachmentsClient } = createService(storage);

    const { proposalId } = await service.reopen('proposal-1', SPACE_ID, request);

    // Nothing is parked on a to-do, so nothing is started for one either.
    expect(workflowsApi.executeWorkflow).not.toHaveBeenCalled();
    // The original keeps its decision; it is only pointed at its successor.
    expect(documents.get('proposal-1')).toMatchObject({
      decision: 'approved',
      status: 'no_action',
      supersededBy: proposalId,
    });
    expect(documents.get(proposalId)).toMatchObject({
      status: 'pending',
      category: 'todo',
      gate: 'none',
      rootProposalId: 'proposal-1',
      supersedes: 'proposal-1',
      revision: 2,
    });
    const successor = documents.get(proposalId);
    expect(successor?.decision).toBeUndefined();
    expect(successor?.decidedBy).toBeUndefined();
    expect(successor?.workflowExecutionId).toBeUndefined();
    expect(successor?.expiresAt).toBeUndefined();
    // Stamped with the reopen, not inherited: the successor is offered now, by
    // whoever took the mark back, and nothing else records either fact.
    expect(successor?.createdBy).toEqual(analyst('decider'));
    expect(Date.parse(successor!.createdAt)).toBeGreaterThan(
      Date.parse(documents.get('proposal-1')!.createdAt)
    );
    // The card exists by the time the call returns, so the conversation can be
    // refreshed on the response rather than polled for.
    expect(attachmentsClient.create).toHaveBeenCalledWith(
      expect.objectContaining({ origin: proposalId })
    );
  });

  it('re-offers a gated to-do created before gateless proposals existed, as a gateless one', async () => {
    const { storage, documents } = createChainStorage(
      manual({
        gate: undefined,
        workflowExecutionId: EXECUTION_ID,
        expiresAt: '2030-01-01T00:00:00.000Z',
      })
    );
    const { service } = createService(storage);

    const { proposalId } = await service.reopen('proposal-1', SPACE_ID, request);

    expect(documents.get(proposalId)).toMatchObject({ gate: 'none' });
    expect(documents.get(proposalId)?.workflowExecutionId).toBeUndefined();
    expect(documents.get(proposalId)?.expiresAt).toBeUndefined();
  });

  it('reports a reopen once the successor is linked', async () => {
    const { storage } = createChainStorage(manual());
    const { service, analytics } = createService(storage);

    const { proposalId } = await service.reopen('proposal-1', SPACE_ID, request);

    expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
    expect(analytics.reportEvent).toHaveBeenCalledWith('proposals_proposal_reopened', {
      proposal_id: 'proposal-1',
      successor_id: proposalId,
      origin: 'nightshift',
      conversation_id: 'conv-1',
      confidence: 'medium',
      impact: 'low',
    });
  });

  it('reports a reopen only for the call that won the race', async () => {
    const { storage } = createChainStorage(manual());
    const { service, analytics } = createService(storage);
    let marked = false;
    const index = storage.index.getMockImplementation()!;
    storage.index.mockImplementation(async (args: { id: string; if_seq_no?: number }) => {
      if (args.id === 'proposal-1' && args.if_seq_no !== undefined) {
        if (marked) {
          throw Object.assign(new Error('version conflict'), { statusCode: 409 });
        }
        marked = true;
      }
      return index(args);
    });

    await Promise.allSettled([
      service.reopen('proposal-1', SPACE_ID, request),
      service.reopen('proposal-1', SPACE_ID, request),
    ]);

    expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
  });

  it('does not fail a reopen that landed when the reporter throws', async () => {
    const { storage } = createChainStorage(manual());
    const { service, analytics } = createService(storage);
    analytics.reportEvent.mockImplementationOnce(() => {
      throw new Error('ebt down');
    });

    await expect(service.reopen('proposal-1', SPACE_ID, request)).resolves.toEqual({
      proposalId: expect.any(String),
    });
  });

  it('leaves exactly one successor when two reopens race', async () => {
    const { storage, documents } = createChainStorage(manual());
    const { service } = createService(storage);
    // Both calls load the original at the same version; only the first mark lands.
    let marked = false;
    const index = storage.index.getMockImplementation()!;
    storage.index.mockImplementation(async (args: { id: string; if_seq_no?: number }) => {
      if (args.id === 'proposal-1' && args.if_seq_no !== undefined) {
        if (marked) {
          throw Object.assign(new Error('version conflict'), { statusCode: 409 });
        }
        marked = true;
      }
      return index(args);
    });

    const results = await Promise.allSettled([
      service.reopen('proposal-1', SPACE_ID, request),
      service.reopen('proposal-1', SPACE_ID, request),
    ]);

    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    const refused = results.find(({ status }) => status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(ProposalConflictError);
    // The loser deleted the row it created, so the chain has one live head.
    const live = [...documents].filter(([id]) => id !== 'proposal-1');
    expect(live).toHaveLength(1);
    expect(documents.get('proposal-1')?.supersededBy).toBe(live[0][0]);
  });

  it.each<[string, Partial<ProposalDocument>]>([
    ['is not a to-do', { category: 'tune' }],
    [
      'ran an action',
      { status: 'succeeded', actionWorkflowId: 'system-alertzero-action-create-rule' },
    ],
    ['is undecided', { decision: undefined, status: 'pending' }],
    ['was dismissed', { decision: 'dismissed' }],
    ['was already re-offered', { supersededBy: 'proposal-2' }],
  ])('refuses a proposal that %s', async (_, overrides) => {
    const { storage } = createChainStorage(manual(overrides));
    const { service, analytics } = createService(storage);

    await expect(service.reopen('proposal-1', SPACE_ID, request)).rejects.toBeInstanceOf(
      ProposalConflictError
    );
    expect(storage.index).not.toHaveBeenCalled();
    expect(analytics.reportEvent).not.toHaveBeenCalled();
  });
});

describe('ProposalsService — gateless proposals', () => {
  const gateless = (overrides: Partial<ProposalDocument> = {}) =>
    baseDocument({
      actionWorkflowId: undefined,
      actionInput: undefined,
      category: 'todo',
      origin: 'nightshift',
      gate: 'none',
      workflowExecutionId: undefined,
      ...overrides,
    });

  describe('create', () => {
    const gatelessParams = (overrides: Record<string, unknown> = {}) =>
      ({
        gate: 'none',
        conversationId: 'conv-1',
        comment: 'Revert the pool-size config change',
        category: 'todo',
        confidence: 'medium',
        origin: 'nightshift',
        ...overrides,
      }) as CreateProposalParams;

    it('stores the gate and attributes the creator to the request', async () => {
      const storage = createStorage();
      const { service, resolveUser } = createService(storage);

      await service.create(gatelessParams(), { spaceId: SPACE_ID, request });

      expect(resolveUser).toHaveBeenCalledWith(request);
      expect(storage.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            gate: 'none',
            status: 'pending',
            createdBy: analyst('decider'),
          }),
        })
      );
    });

    it.each<[string, Record<string, unknown>, new (message: string) => Error]>([
      // An action is refused one step earlier, by the guard that keeps a to-do
      // from running anything whether it is gated or not.
      [
        'an action',
        { actionWorkflowId: 'system-alertzero-action-create-rule' },
        ProposalInvalidActionInputError,
      ],
      ['a gate execution', { workflowExecutionId: EXECUTION_ID }, ProposalInvalidGateError],
      ['a deadline', { expiresAt: '2030-01-01T00:00:00.000Z' }, ProposalInvalidGateError],
    ])('refuses a gateless proposal carrying %s', async (_, overrides, expected) => {
      const storage = createStorage();
      const { service } = createService(storage);

      await expect(
        service.create(gatelessParams(overrides), { spaceId: SPACE_ID, request })
      ).rejects.toBeInstanceOf(expected);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('stores a gateless proposal that carries an action, validated like a gated one', async () => {
      const storage = createStorage();
      const { service, workflowsApi } = createService(storage);

      const proposal = await service.create(
        gatelessParams({
          category: 'tune',
          origin: 'context_engine',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          actionInput: { name: 'Suspicious PowerShell' },
        }),
        { spaceId: SPACE_ID, request }
      );

      expect(proposal).toMatchObject({
        gate: 'none',
        status: 'pending',
        actionWorkflowId: 'system-alertzero-action-create-rule',
      });
      expect(proposal.workflowExecutionId).toBeUndefined();
      expect(workflowsApi.getWorkflow).toHaveBeenCalledWith(
        'system-alertzero-action-create-rule',
        SPACE_ID,
        expect.anything()
      );
    });

    // A gated proposal keeps a workflow it could not read and is gated for it;
    // approving a gateless one starts the action, so it must be able to run.
    it.each<[string, jest.Mock]>([
      ['cannot read', jest.fn().mockRejectedValue(new Error('unavailable'))],
      ['does not have', jest.fn().mockResolvedValue(null)],
      [
        'has disabled',
        jest.fn().mockResolvedValue({
          enabled: false,
          definition: {
            consts: {
              actionMetadata: {
                name: 'Create detection rule',
                category: 'tune',
                impact: 'low',
                reversible: true,
                approvalPolicy: 'always-gate',
              },
            },
          },
        }),
      ],
      [
        'has without valid actionMetadata',
        jest.fn().mockResolvedValue({ enabled: true, definition: { consts: {} } }),
      ],
    ])('refuses a gateless action the space %s', async (_, getWorkflow) => {
      const storage = createStorage();
      const workflowsApi = createWorkflowsApi();
      workflowsApi.getWorkflow = getWorkflow;
      const { service } = createService(storage, workflowsApi);

      await expect(
        service.create(
          gatelessParams({
            category: 'tune',
            origin: 'context_engine',
            actionWorkflowId: 'system-alertzero-action-create-rule',
            actionInput: { name: 'Suspicious PowerShell' },
          }),
          { spaceId: SPACE_ID, request }
        )
      ).rejects.toBeInstanceOf(ProposalInvalidActionInputError);
      expect(storage.index).not.toHaveBeenCalled();
    });
  });

  describe('releaseGate — with an action', () => {
    const RESOLVE_EXECUTION_ID = 'exec-2';
    const withAction = (overrides: Partial<ProposalDocument> = {}) =>
      gateless({
        actionWorkflowId: 'system-alertzero-action-create-rule',
        actionInput: { name: 'Suspicious PowerShell' },
        category: 'tune',
        origin: 'context_engine',
        ...overrides,
      });

    /** Serves the last document written, as Elasticsearch does after `wait_for`. */
    const createLiveStorage = (document: ProposalDocument) => {
      const storage = createStorage(document);
      let current = document;
      let seqNo = 7;
      storage.search.mockImplementation(async () => ({
        hits: { hits: [{ ...searchHit(current), _seq_no: seqNo }], total: { value: 1 } },
      }));
      const write = async ({ document: written }: { document: ProposalDocument }) => {
        current = written;
        seqNo += 1;
        return { _id: 'proposal-1', _seq_no: seqNo, _primary_term: 1 };
      };
      storage.index.mockImplementation(write);
      return { storage, write, current: () => current };
    };

    const runStatus = (status: ExecutionStatus, id = RESOLVE_EXECUTION_ID) => [
      { id, workflowId: 'system-resolve-proposal', status },
    ];

    it('starts the resolve workflow as the approver and records the run', async () => {
      const { storage, current } = createLiveStorage(withAction());
      const { service, workflowsApi } = createService(storage);
      const approval = releaseParams({ rationale: 'Looks right' });

      const released = await service.releaseGate('proposal-1', approval);

      expect(workflowsApi.executeWorkflow).toHaveBeenCalledWith({
        workflowId: 'system-resolve-proposal',
        spaceId: SPACE_ID,
        request: approval.request,
        inputs: {
          proposalId: 'proposal-1',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          approved: true,
          decidedBy: 'decider',
          releasedAt: expect.any(String),
        },
        triggeredBy: 'proposals',
        waitForCompletion: false,
      });
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
      // The mark lands, guarded, before the run starts, so the first approver wins.
      const [[markWrite]] = storage.index.mock.calls;
      expect(markWrite.if_seq_no).toBe(7);
      expect(markWrite.document).toMatchObject({ gateReleasedAt: expect.any(String) });
      // The run is started for that mark, which is how `update` knows it until it is recorded.
      const [[{ inputs }]] = workflowsApi.executeWorkflow.mock.calls;
      expect(inputs.releasedAt).toBe(markWrite.document.gateReleasedAt);
      expect(markWrite.document.resolveExecutionId).toBeUndefined();
      // The decision is the resolve workflow's to write.
      expect(released).toMatchObject({
        status: 'pending',
        rationale: 'Looks right',
        gateReleasedAt: expect.any(String),
        resolveExecutionId: RESOLVE_EXECUTION_ID,
      });
      expect(released.decision).toBeUndefined();
      expect(current()).toMatchObject({ resolveExecutionId: RESOLVE_EXECUTION_ID });
      // Searchable at once, so a run write it beat finds it without waiting on a refresh.
      const [, [recordWrite]] = storage.index.mock.calls;
      expect(recordWrite.document).toMatchObject({ resolveExecutionId: RESOLVE_EXECUTION_ID });
      expect(recordWrite.refresh).toBe(true);
      expect(markWrite.refresh).toBeUndefined();
    });

    it('refreshes the release mark at once when a person waits on the approval', async () => {
      const { storage } = createLiveStorage(withAction());
      const { service } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams({ fastResume: true }));

      const [[markWrite]] = storage.index.mock.calls;
      expect(markWrite.refresh).toBe(true);
    });

    it('starts one resolve run when two approvals loaded the same version', async () => {
      const { storage, write } = createLiveStorage(withAction());
      // Both approvals load before either writes, and only a write at the stored version lands.
      let storedSeqNo = 7;
      storage.index.mockImplementation(
        async ({ document, if_seq_no }: { document: ProposalDocument; if_seq_no?: number }) => {
          await new Promise((resolve) => setImmediate(resolve));
          if (if_seq_no !== undefined && if_seq_no !== storedSeqNo) {
            throw Object.assign(new Error('version conflict'), { statusCode: 409 });
          }
          storedSeqNo += 1;
          return write({ document });
        }
      );
      const { service, workflowsApi } = createService(storage);

      const results = await Promise.allSettled([
        service.releaseGate('proposal-1', releaseParams()),
        service.releaseGate('proposal-1', releaseParams()),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused = results.find(({ status }) => status === 'rejected') as PromiseRejectedResult;
      expect(refused.reason).toBeInstanceOf(ProposalConflictError);
      expect(workflowsApi.executeWorkflow).toHaveBeenCalledTimes(1);
    });

    it('refuses a superseded revision, starting nothing', async () => {
      const storage = createStorage(withAction({ supersededBy: 'proposal-2' }));
      const { service, workflowsApi } = createService(storage);

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toThrow(
        'decide its latest revision instead'
      );
      expect(storage.index).not.toHaveBeenCalled();
      expect(workflowsApi.executeWorkflow).not.toHaveBeenCalled();
    });

    it('stamps a mark later than the one a read lifted, whatever the clock says', async () => {
      const lifted = new Date(Date.now() + 60_000).toISOString();
      const { storage } = createLiveStorage(withAction({ liftedGateReleasedAt: lifted }));
      const { service } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams());

      const [[markWrite]] = storage.index.mock.calls;
      expect(Date.parse(markWrite.document.gateReleasedAt)).toBeGreaterThan(Date.parse(lifted));
    });

    it('records the run even when that run wrote to the proposal first', async () => {
      const { storage, write, current } = createLiveStorage(withAction());
      const { service, logger, workflowsApi } = createService(storage);
      // The run claims its task and writes `executing` before the approval
      // gets to record it, so the record's first, unguarded read is stale.
      let raced = false;
      storage.index.mockImplementation(async ({ document }: { document: ProposalDocument }) => {
        if (document.resolveExecutionId !== undefined && !raced) {
          raced = true;
          await write({ document: { ...current(), status: 'executing' } });
          throw Object.assign(new Error('version conflict'), { statusCode: 409 });
        }
        return write({ document });
      });

      await service.releaseGate('proposal-1', releaseParams());

      expect(workflowsApi.executeWorkflow).toHaveBeenCalledTimes(1);
      expect(current()).toMatchObject({
        status: 'executing',
        resolveExecutionId: RESOLVE_EXECUTION_ID,
      });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('does not record a run once its mark has been lifted', async () => {
      const { storage, current } = createLiveStorage(withAction());
      const { service, workflowsApi } = createService(storage);
      // The run refuses the approver and a read lifts the mark, all before the
      // approval gets to record the run.
      workflowsApi.executeWorkflow.mockImplementation(async () => {
        const { gateReleasedAt: _mark, ...lifted } = current();
        await storage.index({ id: 'proposal-1', document: lifted });
        return { workflowExecutionId: RESOLVE_EXECUTION_ID };
      });

      await service.releaseGate('proposal-1', releaseParams());

      expect(current().gateReleasedAt).toBeUndefined();
      expect(current().resolveExecutionId).toBeUndefined();
    });

    it('refuses an approver the decision cannot be attributed to', async () => {
      const { storage } = createLiveStorage(withAction());
      const { service, resolveUser, workflowsApi } = createService(storage);
      resolveUser.mockResolvedValue({ ...analyst('decider'), username: null });

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBeInstanceOf(
        ProposalForbiddenError
      );
      expect(storage.index).not.toHaveBeenCalled();
      expect(workflowsApi.executeWorkflow).not.toHaveBeenCalled();
    });

    it('refuses an approval of input the approver was not shown', async () => {
      const { storage } = createLiveStorage(withAction());
      const { service, workflowsApi } = createService(storage);

      await expect(
        service.releaseGate('proposal-1', releaseParams({ actionInput: { name: 'Other' } }))
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
      expect(workflowsApi.executeWorkflow).not.toHaveBeenCalled();
    });

    it('reverts the mark when the run cannot be started', async () => {
      const original = withAction();
      const { storage, current } = createLiveStorage(original);
      const { service, workflowsApi } = createService(storage);
      workflowsApi.executeWorkflow.mockRejectedValue(new Error('workflows unavailable'));

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toThrow(
        'workflows unavailable'
      );
      expect(current()).toEqual(original);
    });

    it('dismisses directly, starting nothing', async () => {
      const { storage } = createLiveStorage(withAction());
      const { service, workflowsApi } = createService(storage);

      const decided = await service.releaseGate(
        'proposal-1',
        releaseParams({ approved: false, dismissReason: 'duplicate' })
      );

      expect(decided).toMatchObject({ decision: 'dismissed', status: 'no_action' });
      expect(workflowsApi.executeWorkflow).not.toHaveBeenCalled();
    });

    it.each([
      ['an approval', true],
      ['a dismissal', false],
    ])('refuses %s while the approval is being resolved', async (_, approved) => {
      const { storage } = createLiveStorage(
        withAction({
          gateReleasedAt: '2026-09-01T00:02:00.000Z',
          resolveExecutionId: RESOLVE_EXECUTION_ID,
        })
      );
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        runStatus(ExecutionStatus.RUNNING)
      );

      await expect(
        service.releaseGate('proposal-1', releaseParams({ approved }))
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
      expect(workflowsApi.executeWorkflow).not.toHaveBeenCalled();
    });

    it('lifts the mark of a run that ended without deciding, and starts a new one', async () => {
      const { storage, current } = createLiveStorage(
        withAction({
          gateReleasedAt: '2026-09-01T00:02:00.000Z',
          rationale: 'From the refused approver',
          resolveExecutionId: RESOLVE_EXECUTION_ID,
        })
      );
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        runStatus(ExecutionStatus.COMPLETED)
      );
      workflowsApi.executeWorkflow.mockResolvedValue({ workflowExecutionId: 'exec-3' });

      await service.releaseGate('proposal-1', releaseParams());

      expect(workflowsApi.executeWorkflow).toHaveBeenCalledTimes(1);
      expect(current()).toMatchObject({
        gateReleasedAt: expect.any(String),
        resolveExecutionId: 'exec-3',
      });
      expect(current().rationale).toBeUndefined();
    });
  });

  describe('settling on read — with an action', () => {
    const released = (overrides: Partial<ProposalDocument> = {}) =>
      gateless({
        actionWorkflowId: 'system-alertzero-action-create-rule',
        actionInput: { name: 'Suspicious PowerShell' },
        category: 'tune',
        gateReleasedAt: '2026-09-01T00:02:00.000Z',
        rationale: 'Looks right',
        resolveExecutionId: 'exec-2',
        ...overrides,
      });
    const runStatus = (status: ExecutionStatus) => [
      { id: 'exec-2', workflowId: 'system-resolve-proposal', status },
    ];

    it('lifts the mark, never expiring the proposal, when the run ended undecided', async () => {
      const storage = createStorage(released());
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        runStatus(ExecutionStatus.COMPLETED)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(workflowsApi.getWorkflowExecutionStatuses).toHaveBeenCalledWith(['exec-2'], SPACE_ID, {
        request,
      });
      expect(proposal.status).toBe('pending');
      expect(proposal.gateReleasedAt).toBeUndefined();
      expect(proposal.resolveExecutionId).toBeUndefined();
      expect(proposal.rationale).toBeUndefined();
      expect(proposal.liftedGateReleasedAt).toBe(RELEASED_AT);
      const [[write]] = storage.index.mock.calls;
      expect(write.if_seq_no).toBe(7);
    });

    it('fails an executing proposal whose run crashed', async () => {
      const storage = createStorage(
        released({ decision: 'approved', status: 'executing', decidedBy: analyst('decider') })
      );
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        runStatus(ExecutionStatus.FAILED)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal.status).toBe('failed');
      expect(proposal.executionError).toBe(
        'The resolve execution ended as failed before it settled the proposal.'
      );
    });

    it('leaves the proposal to a run that is still going', async () => {
      const storage = createStorage(released());
      const { service, workflowsApi } = createService(storage);
      workflowsApi.getWorkflowExecutionStatuses.mockResolvedValue(
        runStatus(ExecutionStatus.RUNNING)
      );

      const proposal = await service.get('proposal-1', SPACE_ID, request);

      expect(proposal.gateReleasedAt).toBeDefined();
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('never looks up a gateless proposal nobody approved', async () => {
      const storage = createStorage(gateless());
      const { service, workflowsApi } = createService(storage);

      await service.get('proposal-1', SPACE_ID, request);

      expect(workflowsApi.getWorkflowExecutionStatuses).not.toHaveBeenCalled();
    });

    describe('an approval whose run was never recorded', () => {
      const MARKED_AT = '2026-09-01T00:02:00.000Z';
      const unrecorded = () =>
        released({ resolveExecutionId: undefined, gateReleasedAt: MARKED_AT });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('lifts the mark once it has stayed undecided too long', async () => {
        jest.useFakeTimers({ now: Date.parse(MARKED_AT) + 5 * 60 * 1000 + 1 });
        const storage = createStorage(unrecorded());
        const { service } = createService(storage);

        const proposal = await service.get('proposal-1', SPACE_ID, request);

        expect(proposal.status).toBe('pending');
        expect(proposal.gateReleasedAt).toBeUndefined();
        expect(proposal.rationale).toBeUndefined();
        expect(proposal.liftedGateReleasedAt).toBe(MARKED_AT);
        expect(storage.index).toHaveBeenCalledWith(expect.objectContaining({ if_seq_no: 7 }));
      });

      it('leaves a recent one to the run it started', async () => {
        jest.useFakeTimers({ now: Date.parse(MARKED_AT) + 60 * 1000 });
        const storage = createStorage(unrecorded());
        const { service } = createService(storage);

        const proposal = await service.get('proposal-1', SPACE_ID, request);

        expect(proposal.gateReleasedAt).toBe(MARKED_AT);
        expect(storage.index).not.toHaveBeenCalled();
      });

      it('leaves one the run already decided', async () => {
        jest.useFakeTimers({ now: Date.parse(MARKED_AT) + 60 * 60 * 1000 });
        const storage = createStorage({
          ...unrecorded(),
          decision: 'approved',
          status: 'executing',
          decidedBy: analyst('decider'),
        });
        const { service } = createService(storage);

        const proposal = await service.get('proposal-1', SPACE_ID, request);

        expect(proposal.status).toBe('executing');
        expect(storage.index).not.toHaveBeenCalled();
      });
    });
  });

  describe('clone', () => {
    it('refuses a gateless proposal, which has no gate to re-offer it through', async () => {
      const storage = createStorage(
        gateless({
          actionWorkflowId: 'system-alertzero-action-create-rule',
          category: 'tune',
          decision: 'approved',
          status: 'failed',
          resolveExecutionId: 'exec-2',
        })
      );
      const { service } = createService(storage);

      await expect(service.clone({ id: 'proposal-1' }, SPACE_ID, request)).rejects.toBeInstanceOf(
        ProposalConflictError
      );
      expect(storage.index).not.toHaveBeenCalled();
    });
  });

  describe('releaseGate', () => {
    it('refuses a gateless proposal that is no longer pending', async () => {
      const storage = createStorage(gateless({ status: 'executing' }));
      const { service } = createService(storage);

      await expect(
        service.releaseGate('proposal-1', releaseParams({ approved: true }))
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('refuses a superseded revision, since no gate carries the decision to the live one', async () => {
      const storage = createStorage(gateless({ supersededBy: 'proposal-2' }));
      const { service } = createService(storage);

      await expect(
        service.releaseGate('proposal-1', releaseParams({ approved: true }))
      ).rejects.toThrow('decide its latest revision instead');
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('writes the decision itself, with no gate to resume', async () => {
      const storage = createStorage(gateless());
      const { service, workflowsApi } = createService(storage);

      const decided = await service.releaseGate('proposal-1', releaseParams({ approved: true }));

      expect(decided).toMatchObject({
        decision: 'approved',
        status: 'no_action',
        decisionMode: 'manual',
        decidedBy: analyst('decider'),
      });
      expect(decided.decidedAt).toBeDefined();
      // Nothing is read from or resumed on the workflows side.
      expect(workflowsApi.getWorkflowExecution).not.toHaveBeenCalled();
      expect(workflowsApi.resumeWorkflowExecution).not.toHaveBeenCalled();
      // No revision hold: the decision is already written.
      const [[writeArgs]] = storage.index.mock.calls;
      expect(writeArgs.document.gateReleasedAt).toBeUndefined();
      expect(writeArgs.if_seq_no).toBe(7);
    });

    it('refreshes the decision at once when a person waits on it', async () => {
      const storage = createStorage(gateless());
      const { service } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams({ approved: true, fastResume: true }));

      const [[writeArgs]] = storage.index.mock.calls;
      expect(writeArgs.refresh).toBe(true);
    });

    it('leaves the decision to the next refresh when nobody waits on it, as when an investigation closes', async () => {
      // Still recorded as a person's decision: leaving the flag unset is what skips the refresh.
      const storage = createStorage(gateless());
      const { service } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams({ approved: false }));

      const [[writeArgs]] = storage.index.mock.calls;
      expect(writeArgs.document.decisionMode).toBe('manual');
      expect(writeArgs.refresh).toBeUndefined();
    });

    it('audits nothing for a to-do decided directly, since it starts and ends no action', async () => {
      const storage = createStorage(gateless());
      const audit = createAudit();
      const { service } = createService(storage, undefined, audit);

      const decided = await service.releaseGate(
        'proposal-1',
        releaseParams({ approved: false, dismissReason: 'handled_elsewhere' })
      );

      expect(decided.status).toBe('no_action');
      // The direct write lands through the same audited path as a workflow's.
      expect(storage.index).toHaveBeenCalledTimes(1);
      expect(audit.asScoped).not.toHaveBeenCalled();
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
    });

    it('records a dismissal with its reason and rationale', async () => {
      const storage = createStorage(gateless());
      const { service } = createService(storage);

      const decided = await service.releaseGate(
        'proposal-1',
        releaseParams({ approved: false, dismissReason: 'duplicate', rationale: 'Already done' })
      );

      expect(decided).toMatchObject({
        decision: 'dismissed',
        status: 'no_action',
        dismissReason: 'duplicate',
        rationale: 'Already done',
      });
    });

    it('lets only the first of two concurrent decisions land', async () => {
      const storage = createStorage(gateless());
      let written = false;
      storage.index.mockImplementation(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        if (written) {
          throw Object.assign(new Error('version conflict'), { statusCode: 409 });
        }
        written = true;
        return { _id: 'proposal-1' };
      });
      const { service } = createService(storage);

      const results = await Promise.allSettled([
        service.releaseGate('proposal-1', releaseParams({ approved: true })),
        service.releaseGate('proposal-1', releaseParams({ approved: false })),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused = results.find(({ status }) => status === 'rejected') as PromiseRejectedResult;
      expect(refused.reason).toBeInstanceOf(ProposalConflictError);
    });

    it('refuses a proposal that was already decided', async () => {
      const storage = createStorage(
        gateless({ decision: 'approved', status: 'no_action', decidedBy: analyst('ava') })
      );
      const { service } = createService(storage);

      await expect(
        service.releaseGate('proposal-1', releaseParams({ approved: false }))
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });
  });

  describe('decision telemetry', () => {
    it.each([
      [true, 'approved'],
      [false, 'dismissed'],
    ] as const)('reports a direct decision when approved is %s', async (approved, decision) => {
      const storage = createStorage(gateless());
      const { service, analytics } = createService(storage);

      await service.releaseGate('proposal-1', releaseParams({ approved, rationale: 'private' }));

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(
        'proposals_proposal_decided',
        expect.objectContaining({
          proposal_id: 'proposal-1',
          decision,
          decision_mode: 'manual',
          status: 'no_action',
          gate: 'none',
          origin: 'nightshift',
        })
      );
      expect(JSON.stringify(analytics.reportEvent.mock.calls)).not.toContain('private');
    });

    it('reports nothing when the proposal was already decided', async () => {
      const storage = createStorage(gateless({ decision: 'approved', status: 'no_action' }));
      const { service, analytics } = createService(storage);

      await expect(service.releaseGate('proposal-1', releaseParams())).rejects.toBeInstanceOf(
        ProposalConflictError
      );

      expect(analytics.reportEvent).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('refuses a workflow write to a gateless proposal', async () => {
      const storage = createStorage(gateless());
      const { service } = createService(storage);

      await expect(
        service.update({ id: 'proposal-1', status: 'expired' }, SPACE_ID, CALLER)
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('refuses a workflow write to an action proposal nobody approved', async () => {
      const storage = createStorage(
        gateless({ actionWorkflowId: 'system-alertzero-action-create-rule', category: 'tune' })
      );
      const { service } = createService(storage);

      await expect(
        service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing' },
          SPACE_ID,
          RESOLVE_CALLER
        )
      ).rejects.toBeInstanceOf(ProposalConflictError);
      expect(storage.index).not.toHaveBeenCalled();
    });

    it('accepts the resolve run writing the decision of an approved action proposal', async () => {
      const storage = createStorage(
        gateless({
          actionWorkflowId: 'system-alertzero-action-create-rule',
          category: 'tune',
          gateReleasedAt: '2026-09-01T00:02:00.000Z',
          resolveExecutionId: 'exec-2',
        })
      );
      const { service } = createService(storage);

      const updated = await service.update(
        {
          id: 'proposal-1',
          decision: 'approved',
          status: 'executing',
          decidedBy: analyst('decider'),
          decisionMode: 'manual',
        },
        SPACE_ID,
        RESOLVE_CALLER
      );

      expect(updated).toMatchObject({
        decision: 'approved',
        status: 'executing',
        decidedBy: analyst('decider'),
      });
    });

    describe('a write from anything but the resolve run the approval started', () => {
      const approved = gateless({
        actionWorkflowId: 'system-alertzero-action-create-rule',
        category: 'tune',
        gateReleasedAt: '2026-09-01T00:02:00.000Z',
        resolveExecutionId: 'exec-2',
      });

      it.each([
        ['another workflow', { ...RESOLVE_CALLER, workflowId: 'some-workflow' }],
        ['another resolve run', { ...RESOLVE_CALLER, executionId: 'exec-3' }],
      ])('refuses %s', async (_label, caller) => {
        const storage = createStorage(approved);
        const { service } = createService(storage);

        await expect(
          service.update({ id: 'proposal-1', status: 'expired' }, SPACE_ID, caller)
        ).rejects.toBeInstanceOf(ProposalConflictError);
        expect(storage.index).not.toHaveBeenCalled();
      });

      it.each([
        ['another workflow', CALLER],
        [
          'a resolve run an earlier, lifted approval started',
          { ...RESOLVE_CALLER, releasedAt: '2026-09-01T00:00:00.000Z' },
        ],
        ['a resolve run no approval started', { ...RESOLVE_CALLER, releasedAt: undefined }],
        [
          'a resolve run a user started with the current mark',
          { ...RESOLVE_CALLER, triggeredBy: 'manual' },
        ],
      ])('refuses %s before the run is recorded', async (_label, caller) => {
        const storage = createStorage({ ...approved, resolveExecutionId: undefined });
        const { service } = createService(storage);

        await expect(
          service.update({ id: 'proposal-1', status: 'expired' }, SPACE_ID, caller)
        ).rejects.toBeInstanceOf(ProposalConflictError);
        expect(storage.index).not.toHaveBeenCalled();
      });

      it('accepts the resolve run started for the mark before the run is recorded, recording it', async () => {
        const storage = createStorage({ ...approved, resolveExecutionId: undefined });
        const { service } = createService(storage);

        const updated = await service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing' },
          SPACE_ID,
          { ...RESOLVE_CALLER, executionId: 'exec-unrecorded' }
        );

        expect(updated).toMatchObject({
          decision: 'approved',
          status: 'executing',
          resolveExecutionId: 'exec-unrecorded',
        });
        expect(storage.index).toHaveBeenCalledWith(
          expect.objectContaining({
            document: expect.objectContaining({ resolveExecutionId: 'exec-unrecorded' }),
          })
        );
      });

      it('leaves a recorded run as it is', async () => {
        const storage = createStorage(approved);
        const { service } = createService(storage);

        await service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing' },
          SPACE_ID,
          RESOLVE_CALLER
        );

        expect(storage.index).toHaveBeenCalledWith(
          expect.objectContaining({
            document: expect.objectContaining({ resolveExecutionId: 'exec-2' }),
          })
        );
      });
    });

    describe('racing the approval recording its resolve run', () => {
      const released = gateless({
        actionWorkflowId: 'system-alertzero-action-create-rule',
        category: 'tune',
        gateReleasedAt: '2026-09-01T00:02:00.000Z',
      });
      const versionConflict = () =>
        Object.assign(new Error('version conflict'), { statusCode: 409 });
      const reloadAs = (storage: ReturnType<typeof createStorage>, reloaded: ProposalDocument) =>
        storage.search
          .mockResolvedValueOnce({ hits: { hits: [searchHit(released)], total: { value: 1 } } })
          .mockResolvedValueOnce({
            hits: { hits: [{ ...searchHit(reloaded), _seq_no: 8 }], total: { value: 1 } },
          });
      const decide = { id: 'proposal-1', decision: 'approved', status: 'executing' } as const;

      it('re-applies the write when only the run record landed under it', async () => {
        const storage = createStorage(released);
        reloadAs(storage, { ...released, resolveExecutionId: 'exec-2' });
        storage.index.mockRejectedValueOnce(versionConflict());
        const { service } = createService(storage);

        const updated = await service.update(decide, SPACE_ID, RESOLVE_CALLER);

        expect(updated).toMatchObject({
          decision: 'approved',
          status: 'executing',
          resolveExecutionId: 'exec-2',
        });
        expect(storage.index).toHaveBeenCalledTimes(2);
        expect(storage.index).toHaveBeenLastCalledWith(expect.objectContaining({ if_seq_no: 8 }));
      });

      it('waits for the record that won to become searchable before re-applying', async () => {
        const storage = createStorage(released);
        storage.search
          .mockResolvedValueOnce({ hits: { hits: [searchHit(released)], total: { value: 1 } } })
          // Still the version that just conflicted: the index has not refreshed.
          .mockResolvedValueOnce({ hits: { hits: [searchHit(released)], total: { value: 1 } } })
          .mockResolvedValueOnce({
            hits: {
              hits: [{ ...searchHit({ ...released, resolveExecutionId: 'exec-2' }), _seq_no: 8 }],
              total: { value: 1 },
            },
          });
        storage.index.mockRejectedValueOnce(versionConflict());
        const { service } = createService(storage);

        const updated = await service.update(decide, SPACE_ID, RESOLVE_CALLER);

        expect(updated).toMatchObject({ status: 'executing', resolveExecutionId: 'exec-2' });
        expect(storage.search).toHaveBeenCalledTimes(3);
        expect(storage.index).toHaveBeenLastCalledWith(expect.objectContaining({ if_seq_no: 8 }));
      });

      it('does not retry a change the guards refuse', async () => {
        const storage = createStorage({ ...released, decision: 'approved', status: 'executing' });
        const { service } = createService(storage);

        await expect(service.update(decide, SPACE_ID, RESOLVE_CALLER)).rejects.toBeInstanceOf(
          ProposalConflictError
        );
        expect(storage.search).toHaveBeenCalledTimes(1);
        expect(storage.index).not.toHaveBeenCalled();
      });

      it('does not re-apply the write when the record names another run', async () => {
        const storage = createStorage(released);
        reloadAs(storage, { ...released, resolveExecutionId: 'exec-3' });
        storage.index.mockRejectedValueOnce(versionConflict());
        const { service } = createService(storage);

        await expect(service.update(decide, SPACE_ID, RESOLVE_CALLER)).rejects.toBeInstanceOf(
          ProposalConflictError
        );
        expect(storage.index).toHaveBeenCalledTimes(1);
      });

      it('still conflicts when anything else landed', async () => {
        const storage = createStorage(released);
        reloadAs(storage, { ...released, resolveExecutionId: 'exec-2', rationale: 'Changed' });
        storage.index.mockRejectedValueOnce(versionConflict());
        const { service } = createService(storage);

        await expect(service.update(decide, SPACE_ID, RESOLVE_CALLER)).rejects.toBeInstanceOf(
          ProposalConflictError
        );
        expect(storage.index).toHaveBeenCalledTimes(1);
      });
    });

    describe('auditing an action', () => {
      const approvedAction = (overrides: Partial<ProposalDocument> = {}) =>
        gateless({
          decision: 'approved',
          decidedBy: analyst('analyst'),
          decisionMode: 'manual',
          decidedAt: '2026-09-01T01:00:00.000Z',
          status: 'executing',
          actionWorkflowId: 'system-alertzero-action-create-rule',
          actionInput: { name: 'Suspicious PowerShell' },
          category: 'tune',
          gate: 'none',
          workflowExecutionId: undefined,
          gateReleasedAt: RELEASED_AT,
          resolveExecutionId: 'exec-2',
          ...overrides,
        });

      it('audits the start of an action once, when the write lands only on the retry', async () => {
        const released = gateless({
          actionWorkflowId: 'system-alertzero-action-create-rule',
          category: 'tune',
          gateReleasedAt: RELEASED_AT,
        });
        const storage = createStorage(released);
        storage.search
          // The first load, then the reload after the conflict: only the run record landed.
          .mockResolvedValueOnce({ hits: { hits: [searchHit(released)], total: { value: 1 } } })
          .mockResolvedValueOnce({
            hits: {
              hits: [{ ...searchHit({ ...released, resolveExecutionId: 'exec-2' }), _seq_no: 8 }],
              total: { value: 1 },
            },
          });
        storage.index.mockRejectedValueOnce(
          Object.assign(new Error('version conflict'), { statusCode: 409 })
        );
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        const updated = await service.update(
          { id: 'proposal-1', decision: 'approved', status: 'executing' },
          SPACE_ID,
          RESOLVE_CALLER
        );

        expect(updated.status).toBe('executing');
        expect(storage.index).toHaveBeenCalledTimes(2);
        // The refused first attempt audited nothing: only the write that landed counts.
        expect(audit.events()).toHaveLength(1);
        expect(audit.events()[0]).toMatchObject({ event: { action: 'proposal_action_start' } });
        expect(audit.asScoped).toHaveBeenCalledWith(request);
      });

      it('audits the end of an action written by the resolve run, as the approver', async () => {
        const storage = createStorage(approvedAction());
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update({ id: 'proposal-1', status: 'succeeded' }, SPACE_ID, RESOLVE_CALLER, {
          linkActionExecution: true,
        });

        expect(audit.events()).toMatchObject([
          {
            event: { action: 'proposal_action_end', outcome: 'success' },
            labels: {
              action_workflow_id: 'system-alertzero-action-create-rule',
              ended_by: 'workflow',
              decided_by: 'analyst',
            },
            // The run the approver's release started acts for them.
            user: { name: 'analyst', id: 'analyst-uid' },
          },
        ]);
        expect(audit.asScoped).toHaveBeenCalledWith(request);
      });

      it('audits the start of an action the resolve run began, as the approver', async () => {
        const storage = createStorage(approvedAction({ status: 'pending' }));
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        await service.update({ id: 'proposal-1', status: 'executing' }, SPACE_ID, RESOLVE_CALLER);

        expect(audit.events()).toMatchObject([
          {
            event: { action: 'proposal_action_start' },
            labels: { decided_by: 'analyst' },
            user: { name: 'analyst', id: 'analyst-uid' },
          },
        ]);
      });

      it('audits the start of an action once, as the approver, when the write lands only on the retry', async () => {
        const released = approvedAction({
          status: 'pending',
          resolveExecutionId: undefined,
        });
        const storage = createStorage(released);
        storage.search
          // The first load, then the reload after the conflict: only the run record landed.
          .mockResolvedValueOnce({ hits: { hits: [searchHit(released)], total: { value: 1 } } })
          .mockResolvedValueOnce({
            hits: {
              hits: [{ ...searchHit({ ...released, resolveExecutionId: 'exec-2' }), _seq_no: 8 }],
              total: { value: 1 },
            },
          });
        storage.index.mockRejectedValueOnce(
          Object.assign(new Error('version conflict'), { statusCode: 409 })
        );
        const audit = createAudit();
        const { service } = createService(storage, undefined, audit);

        const updated = await service.update(
          { id: 'proposal-1', status: 'executing' },
          SPACE_ID,
          RESOLVE_CALLER
        );

        expect(updated.status).toBe('executing');
        expect(storage.index).toHaveBeenCalledTimes(2);
        // Only the write that landed counts, and it acts for the approver.
        expect(audit.events()).toMatchObject([
          {
            event: { action: 'proposal_action_start' },
            user: { name: 'analyst', id: 'analyst-uid' },
          },
        ]);
      });
    });
  });
});
