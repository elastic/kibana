/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import {
  InvestigationStatusService,
  assertNoUnexpectedProposals,
  MissingDismissReasonError,
  ProposalDismissFailedError,
} from './investigation_status_service';
import { CloseTargetsChangedError } from './close_targets_changed_error';
import { InvalidTagsError } from './errors';
import { INVESTIGATION_TEMPLATE_ID } from '../../../common/escalations/constants';

const logger = loggingSystemMock.createLogger();
const request = httpServerMock.createKibanaRequest();
const SPACE_ID = 'default';

const MOCK_CONVERSATION = {
  id: 'conv-1',
  title: 'Test investigation',
  template_id: INVESTIGATION_TEMPLATE_ID,
};

// ---------------------------------------------------------------------------
// assertNoUnexpectedProposals (pure helper)
// ---------------------------------------------------------------------------

describe('assertNoUnexpectedProposals', () => {
  const pending = [
    { id: 'p-1', action_name: null },
    { id: 'p-2', action_name: 'Block IP' },
  ];

  it('does nothing when expectedIds is undefined (backwards compat)', () => {
    expect(() => assertNoUnexpectedProposals(pending, undefined)).not.toThrow();
  });

  it('does nothing when all pending ids are in the expected set', () => {
    expect(() =>
      assertNoUnexpectedProposals(pending, ['p-1', 'p-2', 'p-already-decided'])
    ).not.toThrow();
  });

  it('throws CloseTargetsChangedError when a pending id was not expected', () => {
    expect(() => assertNoUnexpectedProposals(pending, ['p-1'])).toThrow(CloseTargetsChangedError);
  });

  it('passes when pending is empty regardless of the expected set', () => {
    expect(() => assertNoUnexpectedProposals([], ['p-1'])).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// InvestigationStatusService.getPreview
// ---------------------------------------------------------------------------

describe('InvestigationStatusService.getPreview', () => {
  const makeDeps = (
    proposalListResult: Array<{
      id: string;
      action?: { name?: string };
      actionWorkflowId?: string;
    }>,
    runningCount = 0
  ) => {
    const proposalsService = {
      // The pending read and the running read share this method and differ by `status`.
      list: jest
        .fn()
        .mockImplementation(async ({ status }: { status: string }) =>
          status === 'executing'
            ? { proposals: [], total: runningCount }
            : { proposals: proposalListResult, total: proposalListResult.length }
        ),
    };
    const proposals = {
      getProposalsService: () => proposalsService,
      getProposalPrivileges: () => ({
        assertCanRead: jest.fn().mockResolvedValue(undefined),
        assertCanManage: jest.fn().mockResolvedValue(undefined),
      }),
    };
    const client = {
      get: jest.fn().mockResolvedValue(MOCK_CONVERSATION),
      patchMetadata: jest.fn(),
    };
    const getConversationClient = jest.fn().mockResolvedValue(client);
    const getProposals = jest.fn().mockReturnValue(proposals);
    const getSpaceId = jest.fn().mockReturnValue(SPACE_ID);

    const service = new InvestigationStatusService({
      getConversationClient,
      getProposals,
      getSpaceId,
      logger,
    });

    return { service, proposalsService };
  };

  it('maps action name from action.name', async () => {
    const { service, proposalsService } = makeDeps([{ id: 'p-1', action: { name: 'Block IP' } }]);
    const result = await service.getPreview(request, 'conv-1');
    expect(result.pending_proposals).toEqual([{ id: 'p-1', action_name: 'Block IP' }]);
    expect(proposalsService.list).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', status: 'pending' }),
      SPACE_ID,
      request
    );
  });

  it('counts the approved proposals whose action is still running', async () => {
    const { service } = makeDeps([], 2);
    const result = await service.getPreview(request, 'conv-1');
    expect(result.running_proposal_count).toBe(2);
    expect(result.pending_proposal_count).toBe(0);
  });

  it('reads the running proposals without the deadline filter, since a running one keeps its deadline', async () => {
    const { service, proposalsService } = makeDeps([], 1);
    await service.getPreview(request, 'conv-1');
    expect(proposalsService.list).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-1',
        status: 'executing',
        excludeSuperseded: true,
        excludeExpired: false,
      }),
      SPACE_ID,
      request
    );
  });

  it('reports no running proposals when none are running', async () => {
    const { service } = makeDeps([{ id: 'p-1' }]);
    const result = await service.getPreview(request, 'conv-1');
    expect(result.running_proposal_count).toBe(0);
  });

  it('falls back to actionWorkflowId when action is absent', async () => {
    const { service } = makeDeps([{ id: 'p-2', actionWorkflowId: 'wf-123' }]);
    const result = await service.getPreview(request, 'conv-1');
    expect(result.pending_proposals).toEqual([{ id: 'p-2', action_name: 'wf-123' }]);
  });

  it('sets action_name to null when neither action nor actionWorkflowId is present', async () => {
    const { service } = makeDeps([{ id: 'p-3' }]);
    const result = await service.getPreview(request, 'conv-1');
    expect(result.pending_proposals).toEqual([{ id: 'p-3', action_name: null }]);
  });

  it('includes pending_proposal_count matching the list length', async () => {
    const { service } = makeDeps([
      { id: 'p-1', action: { name: 'A' } },
      { id: 'p-2', action: { name: 'B' } },
    ]);
    const result = await service.getPreview(request, 'conv-1');
    expect(result.pending_proposal_count).toBe(2);
    expect(result.pending_proposals).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// InvestigationStatusService.setStatus — expected_proposal_ids check
// ---------------------------------------------------------------------------

describe('InvestigationStatusService.setStatus — expected_proposal_ids', () => {
  const makeService = (pendingIds: string[]) => {
    const proposalsService = {
      list: jest.fn().mockResolvedValue({
        proposals: pendingIds.map((id) => ({ id })),
        total: pendingIds.length,
      }),
      releaseGate: jest.fn().mockResolvedValue({}),
    };
    const proposals = {
      getProposalsService: () => proposalsService,
      getProposalPrivileges: () => ({
        assertCanRead: jest.fn().mockResolvedValue(undefined),
        assertCanManage: jest.fn().mockResolvedValue(undefined),
      }),
    };
    const client = {
      get: jest.fn().mockResolvedValue(MOCK_CONVERSATION),
      patchMetadata: jest.fn().mockResolvedValue({ conversation: MOCK_CONVERSATION }),
    };
    const service = new InvestigationStatusService({
      getConversationClient: jest.fn().mockResolvedValue(client),
      getProposals: jest.fn().mockReturnValue(proposals),
      getSpaceId: jest.fn().mockReturnValue(SPACE_ID),
      logger,
    });
    return { service, proposalsService, client };
  };

  it('throws CloseTargetsChangedError when a pending proposal was not expected', async () => {
    const { service } = makeService(['p-1', 'p-surprise']);
    await expect(
      service.setStatus(request, 'conv-1', {
        status: 'closed',
        dismiss_reason: 'no_reason',
        expected_proposal_ids: ['p-1'],
      })
    ).rejects.toBeInstanceOf(CloseTargetsChangedError);
  });

  it('succeeds when an expected proposal is no longer pending', async () => {
    // Only p-1 is still pending; p-2 was decided elsewhere.
    const { service } = makeService(['p-1']);
    await expect(
      service.setStatus(request, 'conv-1', {
        status: 'closed',
        dismiss_reason: 'no_reason',
        expected_proposal_ids: ['p-1', 'p-2'],
      })
    ).resolves.not.toThrow();
  });

  it('skips the check when expected_proposal_ids is absent', async () => {
    const { service } = makeService(['p-surprise']);
    // No expected list → pre-flight is skipped; it still closes.
    await expect(
      service.setStatus(request, 'conv-1', {
        status: 'closed',
        dismiss_reason: 'no_reason',
      })
    ).resolves.not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// InvestigationStatusService.setStatus — when a dismiss reason is required
// ---------------------------------------------------------------------------

describe('InvestigationStatusService.setStatus — dismiss reason requirement', () => {
  const makeService = (pending: Array<{ id: string; skipDiscardReason?: boolean }>) => {
    const proposalsService = {
      list: jest.fn().mockResolvedValue({ proposals: pending, total: pending.length }),
      releaseGate: jest.fn().mockResolvedValue({}),
    };
    const service = new InvestigationStatusService({
      getConversationClient: jest.fn().mockResolvedValue({
        get: jest.fn().mockResolvedValue(MOCK_CONVERSATION),
        patchMetadata: jest.fn().mockResolvedValue({ conversation: MOCK_CONVERSATION }),
      }),
      getProposals: jest.fn().mockReturnValue({
        getProposalsService: () => proposalsService,
        getProposalPrivileges: () => ({
          assertCanRead: jest.fn().mockResolvedValue(undefined),
          assertCanManage: jest.fn().mockResolvedValue(undefined),
        }),
      }),
      getSpaceId: jest.fn().mockReturnValue(SPACE_ID),
      logger,
    });
    return { service, proposalsService };
  };

  it('rejects a close without a reason while a proposal that needs one is pending', async () => {
    const { service } = makeService([{ id: 'p-1' }]);
    await expect(service.setStatus(request, 'conv-1', { status: 'closed' })).rejects.toBeInstanceOf(
      MissingDismissReasonError
    );
  });

  it('closes without a reason when every pending proposal waived it, dismissing them as no_reason', async () => {
    const { service, proposalsService } = makeService([{ id: 'p-1', skipDiscardReason: true }]);

    const result = await service.setStatus(request, 'conv-1', { status: 'closed' });

    expect(result.dismissed_proposal_ids).toEqual(['p-1']);
    expect(proposalsService.releaseGate).toHaveBeenCalledWith(
      'p-1',
      expect.objectContaining({ approved: false, dismissReason: 'no_reason' })
    );
  });

  it('dismisses pending proposals without the fast resume', async () => {
    const { service, proposalsService } = makeService([
      { id: 'p-1', skipDiscardReason: true },
      { id: 'p-2', skipDiscardReason: true },
    ]);

    await service.setStatus(request, 'conv-1', { status: 'closed' });

    expect(proposalsService.releaseGate).toHaveBeenCalledTimes(2);
    for (const [, params] of proposalsService.releaseGate.mock.calls) {
      expect(params).not.toHaveProperty('fastResume');
    }
  });

  it('still requires a reason when a to-do and an action proposal are pending together', async () => {
    const { service } = makeService([{ id: 'p-1', skipDiscardReason: true }, { id: 'p-2' }]);
    await expect(service.setStatus(request, 'conv-1', { status: 'closed' })).rejects.toBeInstanceOf(
      MissingDismissReasonError
    );
  });
});

// ---------------------------------------------------------------------------
// InvestigationStatusService.setStatus — releaseGate error classification
// ---------------------------------------------------------------------------

describe('InvestigationStatusService.setStatus — releaseGate conflict classification', () => {
  const makeDismissService = ({
    releaseGateSideEffect,
    getProposalResult,
  }: {
    /** First call outcome: 'success' | Error to throw */
    releaseGateSideEffect: 'success' | Error;
    /** What proposalsService.get returns (for the conflict re-read path) */
    getProposalResult?: { decision?: string; status: string } | Error;
  }) => {
    const releaseGate = jest
      .fn()
      .mockImplementationOnce(() =>
        releaseGateSideEffect === 'success'
          ? Promise.resolve({})
          : Promise.reject(releaseGateSideEffect)
      )
      // Second call (retry) always succeeds unless explicitly made to fail.
      .mockResolvedValue({});

    const get = jest.fn().mockImplementation(() => {
      if (!getProposalResult) return Promise.resolve({ decision: 'dismissed', status: 'decided' });
      if (getProposalResult instanceof Error) return Promise.reject(getProposalResult);
      return Promise.resolve(getProposalResult);
    });

    const proposalsService = {
      list: jest.fn().mockResolvedValue({ proposals: [{ id: 'p-1' }], total: 1 }),
      releaseGate,
      get,
    };
    const proposals = {
      getProposalsService: () => proposalsService,
      getProposalPrivileges: () => ({
        assertCanRead: jest.fn().mockResolvedValue(undefined),
        assertCanManage: jest.fn().mockResolvedValue(undefined),
      }),
    };
    const client = {
      get: jest.fn().mockResolvedValue(MOCK_CONVERSATION),
      patchMetadata: jest.fn().mockResolvedValue({ conversation: MOCK_CONVERSATION }),
    };
    const service = new InvestigationStatusService({
      getConversationClient: jest.fn().mockResolvedValue(client),
      getProposals: jest.fn().mockReturnValue(proposals),
      getSpaceId: jest.fn().mockReturnValue(SPACE_ID),
      logger,
    });
    return { service, releaseGate, get, patchMetadata: client.patchMetadata };
  };

  it('skips a proposal that was already decided (conflict, re-read shows decided)', async () => {
    const conflictErr = Object.assign(new Error('already decided'), {
      name: 'ProposalConflictError',
    });
    const { service, releaseGate, patchMetadata } = makeDismissService({
      releaseGateSideEffect: conflictErr,
      getProposalResult: { decision: 'approved', status: 'decided' },
    });

    const result = await service.setStatus(request, 'conv-1', {
      status: 'closed',
      dismiss_reason: 'no_reason',
    });

    // Conflict → re-read shows decided → skip, close succeeds.
    expect(releaseGate).toHaveBeenCalledTimes(1);
    expect(patchMetadata).toHaveBeenCalled();
    expect(result.dismissed_proposal_ids).toHaveLength(0);
    expect(result.failed_proposal_ids).toHaveLength(0);
  });

  it('retries and succeeds when the proposal is still pending after a conflict', async () => {
    const conflictErr = Object.assign(new Error('occ lost'), { name: 'ProposalConflictError' });
    const { service, releaseGate, get, patchMetadata } = makeDismissService({
      releaseGateSideEffect: conflictErr,
      // Re-read: still pending.
      getProposalResult: { decision: undefined, status: 'pending' },
    });

    const result = await service.setStatus(request, 'conv-1', {
      status: 'closed',
      dismiss_reason: 'no_reason',
    });

    // First call failed → re-read says still pending → retry → success.
    expect(get).toHaveBeenCalledWith('p-1', SPACE_ID, request);
    expect(releaseGate).toHaveBeenCalledTimes(2);
    expect(patchMetadata).toHaveBeenCalled();
    expect(result.dismissed_proposal_ids).toEqual(['p-1']);
  });

  it('fails the proposal when still pending and retry also fails', async () => {
    const conflictErr = Object.assign(new Error('occ lost'), { name: 'ProposalConflictError' });
    const retryErr = new Error('still failing');

    const proposalsService = {
      list: jest.fn().mockResolvedValue({ proposals: [{ id: 'p-1' }], total: 1 }),
      releaseGate: jest.fn().mockRejectedValueOnce(conflictErr).mockRejectedValueOnce(retryErr),
      get: jest.fn().mockResolvedValue({ decision: undefined, status: 'pending' }),
    };
    const proposals = {
      getProposalsService: () => proposalsService,
      getProposalPrivileges: () => ({
        assertCanRead: jest.fn().mockResolvedValue(undefined),
        assertCanManage: jest.fn().mockResolvedValue(undefined),
      }),
    };
    const client = {
      get: jest.fn().mockResolvedValue(MOCK_CONVERSATION),
      patchMetadata: jest.fn(),
    };
    const service = new InvestigationStatusService({
      getConversationClient: jest.fn().mockResolvedValue(client),
      getProposals: jest.fn().mockReturnValue(proposals),
      getSpaceId: jest.fn().mockReturnValue(SPACE_ID),
      logger,
    });

    // Throws ProposalDismissFailedError; patchMetadata is never called.
    await expect(
      service.setStatus(request, 'conv-1', { status: 'closed', dismiss_reason: 'no_reason' })
    ).rejects.toBeInstanceOf(ProposalDismissFailedError);
    expect(client.patchMetadata).not.toHaveBeenCalled();
  });

  it('skips ProposalNotFoundError directly without re-reading', async () => {
    const notFoundErr = Object.assign(new Error('not found'), { name: 'ProposalNotFoundError' });
    const { service, releaseGate, patchMetadata } = makeDismissService({
      releaseGateSideEffect: notFoundErr,
    });

    const result = await service.setStatus(request, 'conv-1', {
      status: 'closed',
      dismiss_reason: 'no_reason',
    });

    expect(releaseGate).toHaveBeenCalledTimes(1);
    expect(patchMetadata).toHaveBeenCalled();
    expect(result.dismissed_proposal_ids).toHaveLength(0);
    expect(result.failed_proposal_ids).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// InvestigationStatusService.setSeverity
// ---------------------------------------------------------------------------

describe('InvestigationStatusService.setSeverity', () => {
  const makeService = (conversation: Record<string, unknown> = MOCK_CONVERSATION) => {
    const client = {
      get: jest.fn().mockResolvedValue(conversation),
      patchMetadata: jest.fn().mockResolvedValue({ conversation, changedFields: ['severity'] }),
      addEvents: jest.fn().mockResolvedValue([]),
    };
    const service = new InvestigationStatusService({
      getConversationClient: jest.fn().mockResolvedValue(client),
      getProposals: jest.fn().mockReturnValue(undefined),
      getSpaceId: jest.fn().mockReturnValue(SPACE_ID),
      logger,
    });
    return { service, client };
  };

  it('writes the severity and records the change with the previous one', async () => {
    const { service, client } = makeService({
      ...MOCK_CONVERSATION,
      metadata: { severity: 'high' },
    });

    const result = await service.setSeverity(request, 'conv-1', { severity: 'low' });

    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      { severity: 'low' },
      { access: 'converse', refresh: 'wait_for' }
    );
    expect(client.addEvents).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      events: [
        {
          type: 'investigation_severity_changed',
          data: { severity: 'low', previous_severity: 'high' },
        },
      ],
    });
    expect(result).toEqual({
      conversation_id: 'conv-1',
      severity: 'low',
      previous_severity: 'high',
    });
  });

  it('omits the previous severity when none was set', async () => {
    const { service, client } = makeService();

    await service.setSeverity(request, 'conv-1', { severity: 'critical' });

    expect(client.addEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [{ type: 'investigation_severity_changed', data: { severity: 'critical' } }],
      })
    );
  });

  it('does nothing when the severity is unchanged', async () => {
    const { service, client } = makeService({
      ...MOCK_CONVERSATION,
      metadata: { severity: 'medium' },
    });

    await service.setSeverity(request, 'conv-1', { severity: 'medium' });

    expect(client.patchMetadata).not.toHaveBeenCalled();
    expect(client.addEvents).not.toHaveBeenCalled();
  });

  it('still succeeds when the timeline event cannot be written', async () => {
    const { service, client } = makeService();
    client.addEvents.mockRejectedValue(new Error('boom'));

    await expect(service.setSeverity(request, 'conv-1', { severity: 'low' })).resolves.toEqual(
      expect.objectContaining({ severity: 'low' })
    );
    expect(logger.warn).toHaveBeenCalled();
  });

  it('rejects a conversation on another template', async () => {
    const { service, client } = makeService({ ...MOCK_CONVERSATION, template_id: 'escalation' });

    await expect(service.setSeverity(request, 'conv-1', { severity: 'low' })).rejects.toThrow();
    expect(client.patchMetadata).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// InvestigationStatusService tags
// ---------------------------------------------------------------------------

describe('InvestigationStatusService tags', () => {
  const makeService = (metadata: Record<string, unknown> = {}) => {
    const conversation = { ...MOCK_CONVERSATION, metadata };
    const client = {
      get: jest.fn().mockResolvedValue(conversation),
      patchMetadata: jest.fn().mockResolvedValue({ conversation, changedFields: [] }),
      addEvents: jest.fn().mockResolvedValue([]),
    };
    const service = new InvestigationStatusService({
      getConversationClient: jest.fn().mockResolvedValue(client),
      getProposals: jest.fn().mockReturnValue(undefined),
      getSpaceId: jest.fn().mockReturnValue(SPACE_ID),
      logger,
    });
    return { service, client };
  };

  it('adds a user tag as typed and records the change', async () => {
    const { service, client } = makeService({ agent_tags: ['billing'], tags: ['billing'] });

    const result = await service.updateTags(request, 'conv-1', { add: ['Payments incident'] });

    expect(result.tags).toEqual(['Payments incident', 'billing']);
    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      {
        tags: ['Payments incident', 'billing'],
        user_tags: ['Payments incident'],
        removed_tags: [],
        suggested_tags: [],
        tag_evidence: [],
      },
      { access: 'converse', refresh: 'wait_for' }
    );
    expect(client.addEvents).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      events: [
        {
          type: 'investigation_tags_changed',
          data: { added: ['Payments incident'], removed: [] },
        },
      ],
    });
  });

  it('keeps a tag the agent inferred out once a person removes it', async () => {
    const { service, client } = makeService({
      agent_tags: ['team:serch', 'service:checkout'],
      tags: ['service:checkout', 'team:serch'],
    });

    const result = await service.updateTags(request, 'conv-1', { remove: ['team:serch'] });

    expect(result).toEqual({
      conversation_id: 'conv-1',
      tags: ['service:checkout'],
      user_tags: [],
      removed_tags: ['team:serch'],
    });
    expect(client.addEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          { type: 'investigation_tags_changed', data: { added: [], removed: ['team:serch'] } },
        ],
      })
    );
  });

  it('rejects the whole request when a tag is invalid', async () => {
    const { service, client } = makeService();

    await expect(
      service.updateTags(request, 'conv-1', { add: ['urgent', '   '] })
    ).rejects.toBeInstanceOf(InvalidTagsError);
    expect(client.patchMetadata).not.toHaveBeenCalled();
  });

  it('does nothing when the tags are unchanged', async () => {
    const { service, client } = makeService({ user_tags: ['team:search'], tags: ['team:search'] });

    await service.updateTags(request, 'conv-1', { add: ['team:search'] });

    expect(client.patchMetadata).not.toHaveBeenCalled();
    expect(client.addEvents).not.toHaveBeenCalled();
  });

  it('bulk updates and reports the investigation that fails', async () => {
    const { service, client } = makeService();
    client.get.mockResolvedValueOnce({ ...MOCK_CONVERSATION, metadata: {} });
    client.get.mockRejectedValueOnce(new Error('gone'));

    const { results } = await service.bulkUpdateTags(request, ['a', 'b'], { add: ['env:prod'] });

    expect(results).toEqual([
      { id: 'a', ok: true, tags: ['env:prod'] },
      { id: 'b', ok: false, error: 'gone' },
    ]);
  });

  it('renames a tag in every list', async () => {
    const { service, client } = makeService({
      agent_tags: ['team:serch'],
      user_tags: ['team:serch', 'env:prod'],
      removed_tags: [],
      tags: ['env:prod', 'team:serch'],
    });

    const result = await service.renameTag(request, ['conv-1'], 'team:serch', 'team:search');

    expect(result).toEqual({ from: 'team:serch', to: 'team:search', updated: 1, failed: 0 });
    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      {
        agent_tags: ['team:search'],
        user_tags: ['team:search', 'env:prod'],
        removed_tags: [],
        suggested_tags: [],
        tag_evidence: [],
        tags: ['env:prod', 'team:search'],
      },
      { access: 'converse', refresh: 'wait_for' }
    );
  });
  it('confirms a suggestion by adding it, and records the change', async () => {
    const { service, client } = makeService({
      suggested_tags: ['team:streams'],
      tag_evidence: ['team:streams <- github fleet-server catalog owner'],
      tags: [],
    });

    const result = await service.updateTags(request, 'conv-1', { add: ['team:streams'] });

    expect(result.tags).toEqual(['team:streams']);
    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({
        suggested_tags: [],
        tag_evidence: ['team:streams <- github fleet-server catalog owner'],
      }),
      expect.anything()
    );
  });

  it('dismisses a suggestion so it is not suggested again', async () => {
    const { service, client } = makeService({
      suggested_tags: ['team:streams'],
      tag_evidence: ['team:streams <- github'],
      tags: [],
    });

    const result = await service.updateTags(request, 'conv-1', { remove: ['team:streams'] });

    expect(result.removed_tags).toEqual(['team:streams']);
    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({ suggested_tags: [], tag_evidence: [] }),
      expect.anything()
    );
    // Nothing the user sees changed in their effective tags, so no timeline note is written.
    expect(client.addEvents).not.toHaveBeenCalled();
  });
});

describe('InvestigationStatusService.setTeam', () => {
  const makeService = (metadata: Record<string, unknown> = {}) => {
    const conversation = { ...MOCK_CONVERSATION, metadata };
    const client = {
      get: jest.fn().mockResolvedValue(conversation),
      patchMetadata: jest.fn().mockResolvedValue({ conversation, changedFields: [] }),
      addEvents: jest.fn().mockResolvedValue([]),
    };
    const service = new InvestigationStatusService({
      getConversationClient: jest.fn().mockResolvedValue(client),
      getProposals: jest.fn().mockReturnValue(undefined),
      getSpaceId: jest.fn().mockReturnValue(SPACE_ID),
      logger,
    });
    return { service, client };
  };

  it('sets a confirmed team chosen by a person and records the change', async () => {
    const { service, client } = makeService({ team: 'opex-team' });

    const result = await service.setTeam(request, 'conv-1', { team: 'platform' });

    expect(result).toEqual({
      conversation_id: 'conv-1',
      team: 'platform',
      previous_team: 'opex-team',
    });
    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({
        team: 'platform',
        team_status: 'confirmed',
        team_source: 'person',
        team_set_by_person: true,
      }),
      { access: 'converse', refresh: 'wait_for' }
    );
    expect(client.addEvents).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      events: [
        {
          type: 'investigation_team_changed',
          data: { team: 'platform', previous_team: 'opex-team' },
        },
      ],
    });
  });

  it('clears the team but still marks it as a persons choice', async () => {
    const { service, client } = makeService({ team: 'opex-team' });

    const result = await service.setTeam(request, 'conv-1', { team: null });

    expect(result).toEqual({ conversation_id: 'conv-1', previous_team: 'opex-team' });
    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({ team: '', team_set_by_person: true }),
      expect.anything()
    );
  });

  it('hands the team back to the ownership records, forgetting the persons choice', async () => {
    const { service, client } = makeService({ team: 'platform', team_set_by_person: true });

    await service.setTeam(request, 'conv-1', { team: null, automatic: true });

    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({ team: '', team_set_by_person: false }),
      expect.anything()
    );
    expect(client.addEvents).not.toHaveBeenCalled();
  });

  it('writes no timeline note when the team did not change', async () => {
    const { service, client } = makeService({ team: 'platform' });

    await service.setTeam(request, 'conv-1', { team: 'platform' });

    expect(client.addEvents).not.toHaveBeenCalled();
  });

  it('keeps several teams, the first as the main one, and stops suggesting the added ones', async () => {
    const { service, client } = makeService({ team_suggestions: ['sre', 'ops'] });

    await service.setTeam(request, 'conv-1', {
      team: null,
      teams: ['cloud', 'sre'],
      removed_teams: ['ops'],
    });

    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({
        team: 'cloud',
        teams: ['cloud', 'sre'],
        team_suggestions: ['ops'],
        removed_teams: ['ops'],
        team_set_by_person: true,
      }),
      expect.anything()
    );
  });
});
