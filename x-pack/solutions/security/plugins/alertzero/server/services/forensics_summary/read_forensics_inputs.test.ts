/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { MAX_PROPOSALS } from './constants';
import { listForensicsProposals, readAttackAlerts } from './read_forensics_inputs';

const request = {} as KibanaRequest;

const proposal = (id: string, status: string) => ({ id, title: id, status });

const setup = ({
  open,
  newest,
  total,
  openTotals = {},
}: {
  open: Array<ReturnType<typeof proposal>>;
  newest: Array<ReturnType<typeof proposal>>;
  total: number;
  /** A status's total when the service lists fewer than it has. */
  openTotals?: Record<string, number>;
}) => {
  const proposalsService = {
    list: jest.fn(async ({ statuses }: { statuses?: string[] }) => {
      if (!statuses) {
        return { proposals: newest, total };
      }
      const matching = open.filter(({ status }) => statuses.includes(status));
      return {
        proposals: matching,
        total:
          statuses.reduce((sum, status) => sum + (openTotals[status] ?? 0), 0) || matching.length,
      };
    }),
  };
  const proposalPrivileges = { assertCanRead: jest.fn(async () => {}) };
  const list = () =>
    listForensicsProposals({
      proposalsService: proposalsService as never,
      proposalPrivileges,
      conversationId: 'investigation-1',
      spaceId: 'default',
      request,
    });
  return { proposalsService, proposalPrivileges, list };
};

describe('listForensicsProposals', () => {
  it('lists nothing when the caller may not read proposals', async () => {
    const { proposalsService, proposalPrivileges, list } = setup({
      open: [],
      newest: [],
      total: 0,
    });
    proposalPrivileges.assertCanRead.mockRejectedValueOnce(new Error('forbidden'));
    await expect(list()).rejects.toThrow('forbidden');
    expect(proposalPrivileges.assertCanRead).toHaveBeenCalledWith(request);
    expect(proposalsService.list).not.toHaveBeenCalled();
  });

  it('keeps an older open proposal that newer settled ones would push past the limit', async () => {
    const settled = Array.from({ length: MAX_PROPOSALS }, (_, index) =>
      proposal(`settled-${index}`, 'succeeded')
    );
    const { list, proposalsService } = setup({
      open: [proposal('old-pending', 'pending')],
      newest: settled,
      total: MAX_PROPOSALS + 1,
    });
    const { proposals, total } = await list();
    expect(proposals).toHaveLength(MAX_PROPOSALS);
    expect(proposals[0]).toMatchObject({ id: 'old-pending' });
    expect(total).toBe(MAX_PROPOSALS + 1);
    expect(proposalsService.list).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'investigation-1',
        excludeSuperseded: true,
        statuses: ['pending'],
      }),
      'default',
      request
    );
  });

  it('counts every open proposal, including those past the limit', async () => {
    const pending = Array.from({ length: MAX_PROPOSALS }, (_, index) =>
      proposal(`pending-${index}`, 'pending')
    );
    const { list } = setup({
      open: [...pending, proposal('running-1', 'executing')],
      newest: pending,
      total: MAX_PROPOSALS + 3,
      openTotals: { pending: MAX_PROPOSALS + 1 },
    });
    const { proposals, total, awaitingTotal, runningTotal } = await list();
    expect(proposals).toHaveLength(MAX_PROPOSALS);
    expect({ total, awaitingTotal, runningTotal }).toEqual({
      total: MAX_PROPOSALS + 3,
      awaitingTotal: MAX_PROPOSALS + 1,
      runningTotal: 1,
    });
  });

  it('lists an open proposal once when it is also among the newest', async () => {
    const pending = proposal('pending-1', 'pending');
    const { list } = setup({
      open: [pending],
      newest: [pending, proposal('done-1', 'succeeded')],
      total: 2,
    });
    const { proposals, total } = await list();
    expect(proposals.map(({ title }) => title)).toEqual(['pending-1', 'done-1']);
    expect(total).toBe(2);
  });
});

describe('readAttackAlerts', () => {
  it('breaks equal risk scores by time and id, so the same alerts come back in the same order', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
    await readAttackAlerts({ esClient, spaceId: 'default', alertIds: ['a1'] });
    expect(esClient.search.mock.calls[0][0]).toMatchObject({
      sort: [
        { 'kibana.alert.risk_score': { order: 'desc' } },
        { '@timestamp': { order: 'desc' } },
        { 'kibana.alert.uuid': { order: 'asc' } },
      ],
    });
  });
});
