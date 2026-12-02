/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { Case, Observable } from '../../../common/types/domain';
import {
  MAX_SIMILAR_OBSERVABLE_CASES,
  MAX_SIMILAR_SOURCE_OBSERVABLES,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '../../../common/constants';
import { mockCases } from '../../mocks';
import { flattenCaseSavedObject } from '../../common/utils';
import { createCasesClientMock, createCasesClientMockArgs } from '../mocks';
import { selectSimilarKeys, similar } from './similar';

const mockClientArgs = createCasesClientMockArgs();
const mockCasesClient = createCasesClientMock();
const { caseService, observableService, attachmentService, licensingService } =
  mockClientArgs.services;

const SOURCE_CASE_ID = 'source-case';
const IPV4 = OBSERVABLE_TYPE_IPV4.key;
const HOSTNAME = OBSERVABLE_TYPE_HOSTNAME.key;
const ipv4Key = { typeKey: IPV4, value: '127.0.0.1' };
const hostKey = { typeKey: HOSTNAME, value: 'host-1' };

const observable = (
  { typeKey, value }: { typeKey: string; value: string },
  id = `${typeKey}-${value}`
): Observable => ({
  id,
  typeKey,
  value,
  description: null,
  createdAt: '2026-11-06T09:30:00.000Z',
  updatedAt: null,
});

const withFieldObservables = (index: number, observables: Observable[]): Case => ({
  ...flattenCaseSavedObject({ savedObject: mockCases[index] }),
  observables,
});

const setSourceObservables = (fieldObservables: Observable[]) =>
  caseService.getCase.mockResolvedValue({
    ...mockCases[0],
    id: SOURCE_CASE_ID,
    attributes: { ...mockCases[0].attributes, observables: fieldObservables },
  });

/** Counts each key in the case field and in `cases-observables` objects. */
const setCounts = (fieldCounts: number[], typeCounts: number[] = fieldCounts.map(() => 0)) => {
  caseService.countCasesByObservableKeys.mockResolvedValue(fieldCounts);
  observableService.getter.countCasesByKeys.mockResolvedValue(typeCounts);
};

const runSimilar = (params = { page: 1, perPage: 10 }) =>
  similar(SOURCE_CASE_ID, params, mockClientArgs, mockCasesClient);

describe('similar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    licensingService.isAtLeastPlatinum.mockResolvedValue(true);
    setSourceObservables([observable(ipv4Key)]);
    observableService.getter.getKeysForCase.mockResolvedValue([]);
    setCounts([1]);
    observableService.getter.findCasesByKeys.mockResolvedValue({ cases: [], capped: false });
    observableService.getter.getMatchesForCases.mockResolvedValue(new Map());
    observableService.getter.getPreviews.mockResolvedValue(new Map());
    caseService.searchCasesPage.mockResolvedValue({ cases: [], total: 0 });
    attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(new Map());
  });

  it('matches the source observables of both stores, each counted first', async () => {
    observableService.getter.getKeysForCase.mockResolvedValue([hostKey, ipv4Key]);
    setCounts([1, 0], [0, 2]);

    await runSimilar();

    expect(observableService.getter.getKeysForCase).toHaveBeenCalledWith(SOURCE_CASE_ID);
    expect(caseService.countCasesByObservableKeys).toHaveBeenCalledWith(
      expect.objectContaining({ keys: [ipv4Key, hostKey] })
    );
    expect(observableService.getter.countCasesByKeys).toHaveBeenCalledWith({
      keys: [ipv4Key, hostKey],
      owners: ['securitySolution'],
      excludeCaseId: SOURCE_CASE_ID,
    });
    // The rarest first: the IP is held by 1 other case, the host by 2.
    expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith({
      keys: [ipv4Key, hostKey],
      owners: ['securitySolution'],
      excludeCaseId: SOURCE_CASE_ID,
      size: 10_000,
    });
    expect(caseService.searchCasesPage).toHaveBeenCalledWith(
      expect.objectContaining({
        caseOptions: { sortField: 'created_at', sortOrder: 'asc', page: 1, perPage: 10 },
      })
    );
  });

  it('runs every search with one authorization', async () => {
    await runSimilar();

    expect(mockClientArgs.authorization.getAuthorizationFilter).toHaveBeenCalledTimes(1);
  });

  it('refuses a user who cannot find cases, even for a case without observables', async () => {
    setSourceObservables([]);
    mockClientArgs.authorization.getAuthorizationFilter.mockRejectedValueOnce(
      Boom.forbidden('Unauthorized to find cases')
    );

    await expect(runSimilar()).rejects.toThrow('Unauthorized to find cases');
    expect(observableService.getter.getKeysForCase).not.toHaveBeenCalled();
  });

  it.each([
    ['has no observables', []],
    [
      'holds only observables of types that are not configured',
      [observable({ typeKey: 'unknown', value: 'some value' })],
    ],
  ])('finds no similar cases and searches nothing when the case %s', async (_, observables) => {
    setSourceObservables(observables);

    await expect(runSimilar()).resolves.toEqual({
      cases: [],
      page: 1,
      per_page: 10,
      total: 0,
      total_relation: 'eq',
      skipped_common_observables: 0,
    });
    expect(caseService.countCasesByObservableKeys).not.toHaveBeenCalled();
    expect(caseService.searchCasesPage).not.toHaveBeenCalled();
  });

  it('reports the common observables it skipped, and searches nothing when every one is', async () => {
    setCounts([MAX_SIMILAR_OBSERVABLE_CASES], [1]);

    await expect(runSimilar()).resolves.toMatchObject({
      cases: [],
      total: 0,
      total_relation: 'eq',
      skipped_common_observables: 1,
    });
    expect(caseService.searchCasesPage).not.toHaveBeenCalled();
  });

  it('searches nothing when no other case holds a source observable', async () => {
    setCounts([0]);

    await expect(runSimilar()).resolves.toMatchObject({ skipped_common_observables: 0 });
    expect(caseService.searchCasesPage).not.toHaveBeenCalled();
  });

  it('marks the total as a minimum when the cap cut cases off', async () => {
    observableService.getter.findCasesByKeys.mockResolvedValue({
      cases: [{ caseId: mockCases[1].id, sharedCount: 1 }],
      capped: true,
    });
    caseService.searchCasesPage.mockResolvedValue({ cases: [], total: 10_000 });

    await expect(runSimilar()).resolves.toMatchObject({
      total: 10_000,
      total_relation: 'gte',
      skipped_common_observables: 0,
    });
  });

  describe('similar cases on the page', () => {
    const otherKey = { typeKey: IPV4, value: '8.8.8.8' };

    beforeEach(() => {
      observableService.getter.getKeysForCase.mockResolvedValue([hostKey]);
      setCounts([1, 1]);
      caseService.searchCasesPage.mockResolvedValue({
        cases: [
          withFieldObservables(1, [observable(ipv4Key, 'field-ip'), observable(otherKey)]),
          withFieldObservables(2, []),
        ],
        total: 2,
      });
    });

    it('lists the shared observables of both stores and counts them', async () => {
      observableService.getter.getMatchesForCases.mockResolvedValue(
        new Map([
          [mockCases[1].id, { total: 60, observables: [observable(hostKey)] }],
          [mockCases[2].id, { total: 1, observables: [observable(hostKey)] }],
        ])
      );

      const res = await runSimilar();

      expect(observableService.getter.getMatchesForCases).toHaveBeenCalledWith({
        caseIds: [mockCases[1].id, mockCases[2].id],
        keys: [ipv4Key, hostKey],
        size: 50,
      });
      expect(res.cases.map(({ similarities }) => similarities)).toEqual([
        {
          observables: [
            { ...ipv4Key, typeLabel: OBSERVABLE_TYPE_IPV4.label },
            { ...hostKey, typeLabel: OBSERVABLE_TYPE_HOSTNAME.label },
          ],
          total_observables: 61,
        },
        {
          observables: [{ ...hostKey, typeLabel: OBSERVABLE_TYPE_HOSTNAME.label }],
          total_observables: 1,
        },
      ]);
      expect(res).toMatchObject({
        page: 1,
        per_page: 10,
        total: 2,
        total_relation: 'eq',
        skipped_common_observables: 0,
      });
    });

    it("lists the shared observables in the source case's order", async () => {
      caseService.searchCasesPage.mockResolvedValue({
        cases: [withFieldObservables(1, [observable(hostKey), observable(ipv4Key, 'field-ip')])],
        total: 1,
      });

      const res = await runSimilar();

      expect(res.cases[0].similarities.observables.map(({ value }) => value)).toEqual([
        ipv4Key.value,
        hostKey.value,
      ]);
    });

    it('lists the common observables a case shares, though it was not matched on them', async () => {
      setCounts([MAX_SIMILAR_OBSERVABLE_CASES + 1, 1]);

      const res = await runSimilar();

      expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith(
        expect.objectContaining({ keys: [hostKey] })
      );
      expect(res.cases[0].similarities.observables).toEqual([
        { ...ipv4Key, typeLabel: OBSERVABLE_TYPE_IPV4.label },
      ]);
      expect(res.skipped_common_observables).toBe(1);
    });

    it("fills each case's observables and total from both stores", async () => {
      observableService.getter.getPreviews.mockResolvedValue(
        new Map([[mockCases[2].id, { count: 3, oldest: [observable(hostKey, 'type-host')] }]])
      );

      const res = await runSimilar();

      expect(observableService.getter.getPreviews).toHaveBeenCalledWith([
        expect.objectContaining({ id: mockCases[1].id }),
        expect.objectContaining({ id: mockCases[2].id }),
      ]);
      expect(res.cases[1]).toMatchObject({
        observables: [observable(hostKey, 'type-host')],
        total_observables: 3,
      });
      expect(res.cases[0]).toMatchObject({ total_observables: 2 });
    });

    it('returns the attachment totals of each similar case, zero without stats', async () => {
      attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(
        new Map([[mockCases[1].id, { alerts: 3, userComments: 5, events: 2 }]])
      );

      const res = await runSimilar();

      expect(attachmentService.getter.getCaseAttatchmentStats).toHaveBeenCalledWith({
        caseIds: [mockCases[1].id, mockCases[2].id],
      });
      expect(
        res.cases.map(({ id, totalAlerts, totalComment, totalEvents }) => ({
          id,
          totalAlerts,
          totalComment,
          totalEvents,
        }))
      ).toEqual([
        { id: mockCases[1].id, totalAlerts: 3, totalComment: 5, totalEvents: 2 },
        { id: mockCases[2].id, totalAlerts: 0, totalComment: 0, totalEvents: 0 },
      ]);
    });
  });

  it('forwards an explicit sort to the case search', async () => {
    await similar(
      SOURCE_CASE_ID,
      { page: 2, perPage: 5, sortField: 'title', sortOrder: 'desc' },
      mockClientArgs,
      mockCasesClient
    );

    expect(caseService.searchCasesPage).toHaveBeenCalledWith(
      expect.objectContaining({
        caseOptions: { sortField: 'title.keyword', sortOrder: 'desc', page: 2, perPage: 5 },
      })
    );
  });

  it('throws when the license is not platinum', async () => {
    licensingService.isAtLeastPlatinum.mockResolvedValue(false);

    await expect(runSimilar()).rejects.toThrow(
      Boom.forbidden(
        'In order to use the similar cases feature, you must be subscribed to an Elastic Platinum license'
      )
    );
  });
});

describe('selectSimilarKeys', () => {
  const key = (value: string) => ({ typeKey: IPV4, value });

  it('drops keys no other case holds and common keys, rarest first', () => {
    expect(
      selectSimilarKeys(
        [key('a'), key('b'), key('c'), key('d')],
        [3, 0, MAX_SIMILAR_OBSERVABLE_CASES + 1, 1]
      )
    ).toEqual({ matchKeys: [key('d'), key('a')], skippedCommon: 1 });
  });

  it('keeps a key exactly at the common-value threshold', () => {
    expect(selectSimilarKeys([key('a')], [MAX_SIMILAR_OBSERVABLE_CASES])).toEqual({
      matchKeys: [key('a')],
      skippedCommon: 0,
    });
  });

  it('matches at most the limit of source observables, the rarest', () => {
    const keys = Array.from({ length: MAX_SIMILAR_SOURCE_OBSERVABLES + 1 }, (_, index) =>
      key(`${index}`)
    );
    const counts = keys.map((_, index) => (index === 0 ? 5 : 1));

    const { matchKeys } = selectSimilarKeys(keys, counts);

    expect(matchKeys).toHaveLength(MAX_SIMILAR_SOURCE_OBSERVABLES);
    expect(matchKeys).not.toContainEqual(key('0'));
  });
});
