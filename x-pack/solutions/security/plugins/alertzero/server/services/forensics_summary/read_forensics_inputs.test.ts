/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SortCombinations } from '@elastic/elasticsearch/lib/api/types';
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
  openTotal = open.length,
  openPages = [open],
}: {
  open: Array<ReturnType<typeof proposal>>;
  newest: Array<ReturnType<typeof proposal>>;
  total: number;
  /** The open total when the service lists fewer than it has. */
  openTotal?: number;
  /** The open rows each page returns, after the service drops those it settles. */
  openPages?: Array<Array<ReturnType<typeof proposal>>>;
}) => {
  const proposalsService = {
    list: jest.fn(
      async (
        { statuses, from = 0 }: { statuses?: string[]; from?: number },
        _spaceId: string,
        _request: KibanaRequest,
        _sort?: SortCombinations[]
      ) =>
        statuses
          ? { proposals: openPages[from / MAX_PROPOSALS] ?? [], total: openTotal }
          : { proposals: newest, total }
    ),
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
        statuses: ['pending', 'executing'],
      }),
      'default',
      request,
      expect.any(Array)
    );
  });

  // `pending` sorts after `executing`, so a descending status sort lists those awaiting a decision first.
  it('sorts open proposals awaiting a decision ahead of running ones, before the limit', async () => {
    const { list, proposalsService } = setup({ open: [], newest: [], total: 0 });
    await list();
    const openCall = proposalsService.list.mock.calls.find(([{ statuses }]) => statuses);
    expect(openCall?.[3]?.[0]).toEqual({ status: { order: 'desc' } });
  });

  // One search returns a full page of open rows and their count, so a proposal approved mid-read
  // can't be counted under both states.
  it('reads a full page of open proposals and their count in one search', async () => {
    const pending = Array.from({ length: MAX_PROPOSALS }, (_, index) =>
      proposal(`pending-${index}`, 'pending')
    );
    const { list, proposalsService } = setup({
      open: pending,
      newest: pending,
      total: MAX_PROPOSALS + 3,
      openTotal: MAX_PROPOSALS + 1,
    });
    const { proposals, total, openTotal } = await list();
    expect(proposals).toHaveLength(MAX_PROPOSALS);
    expect({ total, openTotal }).toEqual({
      total: MAX_PROPOSALS + 3,
      openTotal: MAX_PROPOSALS + 1,
    });
    expect(proposalsService.list).toHaveBeenCalledTimes(2);
  });

  it('refills the open rows the service settles away before using settled ones', async () => {
    const firstPage = Array.from({ length: MAX_PROPOSALS - 1 }, (_, index) =>
      proposal(`pending-${index}`, 'pending')
    );
    const running = proposal('running-1', 'executing');
    const { list, proposalsService } = setup({
      open: [...firstPage, running],
      openPages: [firstPage, [firstPage[0], running]],
      newest: [proposal('done-1', 'succeeded')],
      total: MAX_PROPOSALS + 1,
      openTotal: MAX_PROPOSALS,
    });
    const { proposals, openTotal } = await list();
    expect(proposals).toHaveLength(MAX_PROPOSALS);
    expect(proposals.at(-1)).toMatchObject({ title: 'running-1' });
    expect(proposals.map(({ title }) => title)).not.toContain('done-1');
    expect(openTotal).toBe(MAX_PROPOSALS);
    expect(proposalsService.list).toHaveBeenCalledWith(
      expect.objectContaining({ from: MAX_PROPOSALS }),
      'default',
      request,
      expect.any(Array)
    );
  });

  it('stops refilling after a few pages', async () => {
    const { list, proposalsService } = setup({
      open: [],
      openPages: [],
      newest: [],
      total: MAX_PROPOSALS * 10,
      openTotal: MAX_PROPOSALS * 10,
    });
    await list();
    const openCalls = proposalsService.list.mock.calls.filter(([{ statuses }]) => statuses);
    expect(openCalls).toHaveLength(3);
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
