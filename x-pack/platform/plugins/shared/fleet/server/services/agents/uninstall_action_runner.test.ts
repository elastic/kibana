/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';

import { appContextService } from '../app_context';
import { SO_SEARCH_LIMIT } from '../../constants';

import { createAgentAction, createErrorActionResults } from './actions';
import { getCancelledActions } from './action_status';
import { getAgentPolicyRestrictions, isAgentlessAgent, isHostedAgent } from './hosted_agent';
import { uninstallBatch } from './uninstall_action_runner';

jest.mock('./actions', () => ({
  createAgentAction: jest.fn(),
  createErrorActionResults: jest.fn(),
}));

jest.mock('./action_status', () => ({
  getCancelledActions: jest.fn(),
}));

jest.mock('./hosted_agent', () => ({
  getAgentPolicyRestrictions: jest.fn(),
  isHostedAgent: jest.fn(),
  isAgentlessAgent: jest.fn(),
}));

jest.mock('../app_context', () => ({
  appContextService: {
    getInternalUserSOClientForSpaceId: jest.fn(),
    getLogger: jest
      .fn()
      .mockReturnValue({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

const mockCreateAgentAction = createAgentAction as jest.MockedFunction<typeof createAgentAction>;
const mockCreateErrorActionResults = createErrorActionResults as jest.MockedFunction<
  typeof createErrorActionResults
>;
const mockGetCancelledActions = getCancelledActions as jest.MockedFunction<
  typeof getCancelledActions
>;
const mockGetAgentPolicyRestrictions = getAgentPolicyRestrictions as jest.MockedFunction<
  typeof getAgentPolicyRestrictions
>;
const mockIsAgentlessAgent = isAgentlessAgent as jest.MockedFunction<typeof isAgentlessAgent>;
const mockIsHostedAgent = isHostedAgent as jest.MockedFunction<typeof isHostedAgent>;
const mockGetInternalSOClient =
  appContextService.getInternalUserSOClientForSpaceId as jest.MockedFunction<
    typeof appContextService.getInternalUserSOClientForSpaceId
  >;

const START_TIME = '2026-10-30T18:00:00.000Z';
const EXPIRATION = '2026-10-31T18:00:00.000Z';
const timing = { startTime: START_TIME, expiration: EXPIRATION, spaceId: 'default' };

const makeAgent = (
  id: string,
  overrides: { uninstallPending?: boolean; agentMetadata?: Record<string, unknown> } = {}
) =>
  ({
    id,
    policy_id: 'policy-1',
    active: true,
    uninstall_pending: overrides.uninstallPending ?? true,
    local_metadata: {
      elastic: { agent: overrides.agentMetadata ?? { uninstallable: true } },
    },
  }) as any;

describe('uninstallBatch', () => {
  let esClient: jest.Mocked<ElasticsearchClient>;
  let soClient: jest.Mocked<SavedObjectsClientContract>;
  let internalSoClient: jest.Mocked<SavedObjectsClientContract>;

  beforeEach(() => {
    jest.clearAllMocks();
    esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    soClient = savedObjectsClientMock.create();
    internalSoClient = savedObjectsClientMock.create();
    mockGetInternalSOClient.mockReturnValue(internalSoClient);
    mockGetAgentPolicyRestrictions.mockResolvedValue({} as any);
    mockIsHostedAgent.mockReturnValue(false);
    mockIsAgentlessAgent.mockReturnValue(false);
    mockCreateAgentAction.mockResolvedValue({ id: 'action-1' } as any);
    mockCreateErrorActionResults.mockResolvedValue([]);
    mockGetCancelledActions.mockResolvedValue([]);
    mockCreateErrorActionResults.mockResolvedValue([]);
  });

  it('creates an UNINSTALL action with start_time and expiration for eligible agents', async () => {
    const result = await uninstallBatch(
      esClient,
      soClient,
      [makeAgent('a1'), makeAgent('a2')],
      timing
    );

    expect(result).toEqual({ actionId: expect.any(String) });
    expect(mockCreateAgentAction).toHaveBeenCalledWith(
      esClient,
      internalSoClient,
      expect.objectContaining({
        agents: ['a1', 'a2'],
        type: 'UNINSTALL',
        start_time: START_TIME,
        expiration: EXPIRATION,
        namespaces: ['default'],
      }),
      expect.anything()
    );
    expect(mockCreateAgentAction.mock.calls[0][2]).not.toHaveProperty('data');
    expect(mockCreateErrorActionResults).toHaveBeenCalledWith(
      esClient,
      expect.any(String),
      {},
      expect.any(String)
    );
  });

  it('excludes agents without the uninstallable flag', async () => {
    await uninstallBatch(
      esClient,
      soClient,
      [makeAgent('old', { agentMetadata: {} }), makeAgent('new')],
      timing
    );

    expect(mockCreateAgentAction).toHaveBeenCalledWith(
      esClient,
      internalSoClient,
      expect.objectContaining({ agents: ['new'] }),
      expect.anything()
    );
    const errorsArg = (mockCreateErrorActionResults as jest.Mock).mock.calls[0][2];
    expect(Object.keys(errorsArg)).toEqual(['old']);
    expect(errorsArg.old.message).toMatch(/does not support the uninstall action/i);
  });

  it('excludes unprivileged agents', async () => {
    await uninstallBatch(
      esClient,
      soClient,
      [makeAgent('unpriv', { agentMetadata: { uninstallable: true, unprivileged: true } })],
      timing
    );

    const errorsArg = (mockCreateErrorActionResults as jest.Mock).mock.calls[0][2];
    expect(errorsArg.unpriv.message).toMatch(/unprivileged/i);
    expect(mockCreateAgentAction).toHaveBeenCalledWith(
      esClient,
      internalSoClient,
      expect.objectContaining({ agents: [] }),
      expect.anything()
    );
  });

  it('excludes agents that have not been unenrolled first', async () => {
    await uninstallBatch(
      esClient,
      soClient,
      [makeAgent('enrolled', { uninstallPending: false }), makeAgent('pending')],
      timing
    );

    expect(mockCreateAgentAction).toHaveBeenCalledWith(
      esClient,
      internalSoClient,
      expect.objectContaining({ agents: ['pending'] }),
      expect.anything()
    );
    const errorsArg = (mockCreateErrorActionResults as jest.Mock).mock.calls[0][2];
    expect(Object.keys(errorsArg)).toEqual(['enrolled']);
    expect(errorsArg.enrolled.message).toMatch(/must be unenrolled/i);
  });

  it('excludes hosted agents', async () => {
    mockIsHostedAgent.mockImplementation((_, agent) => agent.id === 'hosted-1');

    await uninstallBatch(esClient, soClient, [makeAgent('hosted-1'), makeAgent('ok')], timing);

    expect(mockCreateAgentAction).toHaveBeenCalledWith(
      esClient,
      internalSoClient,
      expect.objectContaining({ agents: ['ok'] }),
      expect.anything()
    );
    const errorsArg = (mockCreateErrorActionResults as jest.Mock).mock.calls[0][2];
    expect(errorsArg['hosted-1'].message).toMatch(/hosted agent policy/i);
  });

  it('excludes agentless agents', async () => {
    mockIsAgentlessAgent.mockImplementation((_, agent) => agent.id === 'agentless-1');

    await uninstallBatch(esClient, soClient, [makeAgent('agentless-1'), makeAgent('ok')], timing);

    const errorsArg = (mockCreateErrorActionResults as jest.Mock).mock.calls[0][2];
    expect(Object.keys(errorsArg)).toEqual(['agentless-1']);
    expect(errorsArg['agentless-1'].message).toMatch(/managed agent/i);
  });

  it('writes the action before the error results, so a batch always has an action document', async () => {
    const callOrder: string[] = [];
    mockCreateAgentAction.mockImplementation(async () => {
      callOrder.push('createAgentAction');
      return { id: 'action-1' } as any;
    });
    mockCreateErrorActionResults.mockImplementation(async () => {
      callOrder.push('createErrorActionResults');
      return [];
    });

    await uninstallBatch(esClient, soClient, [makeAgent('x', { uninstallPending: false })], timing);

    expect(callOrder).toEqual(['createAgentAction', 'createErrorActionResults']);
  });

  it('uses actionId and total from options when provided', async () => {
    const result = await uninstallBatch(esClient, soClient, [makeAgent('a1')], {
      ...timing,
      actionId: 'preset-action-id',
      total: 42,
    });

    expect(result).toEqual({ actionId: 'preset-action-id' });
    expect(mockCreateAgentAction).toHaveBeenCalledWith(
      esClient,
      internalSoClient,
      expect.objectContaining({ id: 'preset-action-id', total: 42 }),
      expect.anything()
    );
  });

  describe('when run by the async runner', () => {
    const asyncOptions = { ...timing, actionId: 'bulk-action', isAsyncRun: true };

    afterEach(() => {
      jest.useRealTimers();
    });

    it('does not publish more UNINSTALL documents once the action was cancelled', async () => {
      mockGetCancelledActions.mockResolvedValue([{ actionId: 'bulk-action' }]);

      const result = await uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);

      expect(result).toEqual({ actionId: 'bulk-action' });
      expect(mockCreateAgentAction).not.toHaveBeenCalled();
      expect(mockCreateErrorActionResults).not.toHaveBeenCalled();
    });

    it('still skips a cancelled action when its cancel is on a full page of cancels', async () => {
      mockGetCancelledActions.mockResolvedValue([
        ...Array.from({ length: SO_SEARCH_LIMIT - 1 }, (_, i) => ({ actionId: `other-${i}` })),
        { actionId: 'bulk-action' },
      ]);

      await uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);

      expect(mockCreateAgentAction).not.toHaveBeenCalled();
    });

    it('fails the batch instead of publishing when a full page of cancels does not settle it', async () => {
      mockGetCancelledActions.mockResolvedValue(
        Array.from({ length: SO_SEARCH_LIMIT }, (_, i) => ({ actionId: `other-${i}` }))
      );

      await expect(
        uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions)
      ).rejects.toThrow('Could not tell whether uninstall action bulk-action was cancelled');
      expect(mockCreateAgentAction).not.toHaveBeenCalled();
    });

    it('only looks for cancels made since the action was requested', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:00:00.000Z'));

      await uninstallBatch(esClient, soClient, [makeAgent('a1')], {
        ...asyncOptions,
        createdAt: '2026-10-30T16:59:00.000Z',
      });

      expect(mockGetCancelledActions).toHaveBeenCalledWith(esClient, {
        since: '2026-10-30T16:59:00.000Z',
      });
    });

    it('still publishes when only another action was cancelled', async () => {
      mockGetCancelledActions.mockResolvedValue([{ actionId: 'other-action' }]);
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:00:00.000Z'));

      await uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);

      expect(mockCreateAgentAction).toHaveBeenCalledTimes(1);
    });

    it('keeps the requested start_time while enough time is left to cancel', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:30:00.000Z'));

      await uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);

      expect(mockCreateAgentAction).toHaveBeenCalledWith(
        esClient,
        internalSoClient,
        expect.objectContaining({ start_time: START_TIME, expiration: EXPIRATION }),
        expect.anything()
      );
    });

    it('skips the agents of a batch that runs too late to be cancelled, without moving the times', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:55:00.000Z'));

      await uninstallBatch(esClient, soClient, [makeAgent('a1'), makeAgent('a2')], asyncOptions);

      expect(mockCreateAgentAction).toHaveBeenCalledWith(
        esClient,
        internalSoClient,
        expect.objectContaining({ agents: [], start_time: START_TIME, expiration: EXPIRATION }),
        expect.anything()
      );
      expect(mockCreateErrorActionResults).toHaveBeenCalledWith(
        esClient,
        'bulk-action',
        expect.objectContaining({ a1: expect.any(Error), a2: expect.any(Error) }),
        'agents not eligible for uninstall'
      );
      const errors = mockCreateErrorActionResults.mock.calls[0][2];
      expect(errors.a1.message).toContain('was not scheduled');
    });

    it('never publishes an action whose expiration has already passed', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-05T00:00:00.000Z'));

      await uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);

      expect(mockCreateAgentAction).toHaveBeenCalledWith(
        esClient,
        internalSoClient,
        expect.objectContaining({ agents: [], expiration: EXPIRATION }),
        expect.anything()
      );
    });

    it('fails the batch when the error results of skipped agents could not be written', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:00:00.000Z'));
      mockCreateErrorActionResults.mockResolvedValue(['x']);

      await expect(
        uninstallBatch(
          esClient,
          soClient,
          [makeAgent('x', { uninstallPending: false })],
          asyncOptions
        )
      ).rejects.toThrow('Could not write the error results of 1 of 1 agents');
      // the action document is already there, so a retry has nothing to publish again
      expect(mockCreateAgentAction).toHaveBeenCalledTimes(1);
    });

    it('writes the action document under an id fixed by the action and its agents', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:00:00.000Z'));

      await uninstallBatch(esClient, soClient, [makeAgent('a1'), makeAgent('a2')], asyncOptions);
      await uninstallBatch(esClient, soClient, [makeAgent('a2'), makeAgent('a1')], asyncOptions);
      await uninstallBatch(esClient, soClient, [makeAgent('a3')], asyncOptions);

      const [first, again, other] = mockCreateAgentAction.mock.calls.map(
        (call) => (call[3] as { documentId: string }).documentId
      );
      expect(first).toMatch(/^bulk-action-/);
      expect(again).toEqual(first);
      expect(other).not.toEqual(first);
    });

    it('retries the compensating cancel instead of leaving the batch scheduled', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:00:00.000Z'));
      mockGetCancelledActions
        .mockResolvedValueOnce([])
        .mockResolvedValue([{ actionId: 'bulk-action' }]);
      mockCreateAgentAction
        .mockResolvedValueOnce({ id: 'bulk-action' } as any)
        .mockRejectedValueOnce(new Error('no_shard_available_action_exception'))
        .mockResolvedValueOnce({ id: 'cancel' } as any);

      const done = uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);
      await jest.runAllTimersAsync();
      await done;

      expect(mockCreateAgentAction.mock.calls.filter((c) => c[2].type === 'CANCEL')).toHaveLength(
        2
      );
    });

    it('assumes the action was cancelled when a full page of cancels does not settle it after publishing', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:00:00.000Z'));
      mockGetCancelledActions
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(
          Array.from({ length: SO_SEARCH_LIMIT }, (_, i) => ({ actionId: `other-${i}` }))
        );

      await uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);

      expect(mockCreateAgentAction.mock.calls[1][2]).toMatchObject({ type: 'CANCEL' });
    });

    it('cancels the batch it just published when a cancel landed while publishing', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:00:00.000Z'));
      mockGetCancelledActions
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ actionId: 'bulk-action' }]);

      await uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);

      expect(mockCreateAgentAction).toHaveBeenCalledTimes(2);
      expect(mockCreateAgentAction.mock.calls[0][2]).toMatchObject({ type: 'UNINSTALL' });
      expect(mockCreateAgentAction.mock.calls[1][2]).toMatchObject({
        type: 'CANCEL',
        agents: ['a1'],
        data: { target_id: 'bulk-action' },
      });
    });

    it('does not cancel anything when no cancel landed while publishing', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-30T17:00:00.000Z'));
      mockGetCancelledActions.mockResolvedValue([]);

      await uninstallBatch(esClient, soClient, [makeAgent('a1')], asyncOptions);

      expect(mockCreateAgentAction).toHaveBeenCalledTimes(1);
    });
  });

  it('does not fail a request-time batch when an error result could not be written', async () => {
    mockCreateErrorActionResults.mockResolvedValue(['x']);

    await expect(
      uninstallBatch(esClient, soClient, [makeAgent('x', { uninstallPending: false })], timing)
    ).resolves.toEqual({ actionId: expect.any(String) });
    expect(mockGetCancelledActions).not.toHaveBeenCalled();
  });
});
