/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { Case, Observable } from '../../../common/types/domain';
import { OBSERVABLE_TYPE_HOSTNAME, OBSERVABLE_TYPE_IPV4 } from '../../../common/constants';
import { mockCases } from '../../mocks';
import { flattenCaseSavedObject } from '../../common/utils';
import { createCasesClientMock, createCasesClientMockArgs } from '../mocks';
import { similar } from './similar';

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

const runSimilar = (params = { page: 1, perPage: 10 }) =>
  similar(SOURCE_CASE_ID, params, mockClientArgs, mockCasesClient);

describe('similar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    licensingService.isAtLeastPlatinum.mockResolvedValue(true);
    setSourceObservables([observable(ipv4Key)]);
    observableService.getter.getKeysForCase.mockResolvedValue([]);
    observableService.getter.findCasesByKeys.mockResolvedValue({ caseIds: [], capped: false });
    observableService.getter.getMatchesForCases.mockResolvedValue(new Map());
    observableService.getter.getPreviews.mockResolvedValue(new Map());
    caseService.searchCasesByObservableKeys.mockResolvedValue({ cases: [], total: 0 });
    attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(new Map());
  });

  it('matches every source observable of both stores, once each', async () => {
    observableService.getter.getKeysForCase.mockResolvedValue([hostKey, ipv4Key]);

    await runSimilar();

    expect(observableService.getter.getKeysForCase).toHaveBeenCalledWith(SOURCE_CASE_ID);
    expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith({
      keys: [ipv4Key, hostKey],
      owners: ['securitySolution'],
      excludeCaseId: SOURCE_CASE_ID,
      size: 10_000,
    });
    expect(caseService.searchCasesByObservableKeys).toHaveBeenCalledWith(
      expect.objectContaining({
        caseOptions: expect.objectContaining({
          sortField: 'created_at',
          sortOrder: 'asc',
          page: 1,
          perPage: 10,
        }),
      })
    );
  });

  it('matches on more than 1,000 source observables', async () => {
    const keys = Array.from({ length: 1_001 }, (_, index) => ({
      typeKey: IPV4,
      value: `10.0.${Math.floor(index / 256)}.${index % 256}`,
    }));
    setSourceObservables([]);
    observableService.getter.getKeysForCase.mockResolvedValue(keys);

    await runSimilar();

    expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith(
      expect.objectContaining({ keys })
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
    });
    expect(observableService.getter.findCasesByKeys).not.toHaveBeenCalled();
    expect(caseService.searchCasesByObservableKeys).not.toHaveBeenCalled();
  });

  it("skips the source case's objects of types that are no longer configured", async () => {
    observableService.getter.getKeysForCase.mockResolvedValue([
      { typeKey: 'unknown', value: 'some value' },
    ]);

    await runSimilar();

    expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith(
      expect.objectContaining({ keys: [ipv4Key] })
    );
  });

  it('marks the total as a minimum when the cap cut cases off', async () => {
    observableService.getter.findCasesByKeys.mockResolvedValue({
      caseIds: [mockCases[1].id],
      capped: true,
    });
    caseService.searchCasesByObservableKeys.mockResolvedValue({ cases: [], total: 10_000 });

    await expect(runSimilar()).resolves.toMatchObject({
      total: 10_000,
      total_relation: 'gte',
    });
  });

  describe('similar cases on the page', () => {
    const otherKey = { typeKey: IPV4, value: '8.8.8.8' };

    beforeEach(() => {
      observableService.getter.getKeysForCase.mockResolvedValue([hostKey]);
      caseService.searchCasesByObservableKeys.mockResolvedValue({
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
          [mockCases[1].id, { count: 60, oldest: [observable(hostKey)] }],
          [mockCases[2].id, { count: 1, oldest: [observable(hostKey)] }],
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
      });
    });

    it("lists the shared observables in the source case's order", async () => {
      caseService.searchCasesByObservableKeys.mockResolvedValue({
        cases: [withFieldObservables(1, [observable(hostKey), observable(ipv4Key, 'field-ip')])],
        total: 1,
      });

      const res = await runSimilar();

      expect(res.cases[0].similarities.observables.map(({ value }) => value)).toEqual([
        ipv4Key.value,
        hostKey.value,
      ]);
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

    it.each([
      [
        'in its field and as an object',
        [observable(ipv4Key, 'field-ip')],
        { count: 1, oldest: [observable(ipv4Key, 'type-ip')] },
      ],
      [
        'twice as objects',
        [],
        { count: 2, oldest: [observable(ipv4Key, 'type-ip-1'), observable(ipv4Key, 'type-ip-2')] },
      ],
    ])(
      'lists and counts a shared observable once when the case holds it %s',
      async (_, fieldObservables, typeMatch) => {
        caseService.searchCasesByObservableKeys.mockResolvedValue({
          cases: [withFieldObservables(1, fieldObservables)],
          total: 1,
        });
        observableService.getter.getMatchesForCases.mockResolvedValue(
          new Map([[mockCases[1].id, typeMatch]])
        );

        const res = await runSimilar();

        expect(res.cases[0].similarities).toEqual({
          observables: [{ ...ipv4Key, typeLabel: OBSERVABLE_TYPE_IPV4.label }],
          total_observables: 1,
        });
      }
    );

    it('lists the first 50 shared observables in source order and counts every one', async () => {
      const keys = Array.from({ length: 60 }, (_, index) => ({
        typeKey: IPV4,
        value: `10.0.0.${index}`,
      }));
      setSourceObservables([]);
      observableService.getter.getKeysForCase.mockResolvedValue(keys);
      // The field holds the later half of the source's observables, the objects the earlier half.
      caseService.searchCasesByObservableKeys.mockResolvedValue({
        cases: [
          withFieldObservables(
            1,
            keys.slice(30).map((key) => observable(key))
          ),
        ],
        total: 1,
      });
      observableService.getter.getMatchesForCases.mockResolvedValue(
        new Map([
          [mockCases[1].id, { count: 30, oldest: keys.slice(0, 30).map((key) => observable(key)) }],
        ])
      );

      const [{ similarities }] = (await runSimilar()).cases;

      expect(similarities.observables.map(({ value }) => value)).toEqual(
        keys.slice(0, 50).map(({ value }) => value)
      );
      expect(similarities.total_observables).toBe(60);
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

    expect(caseService.searchCasesByObservableKeys).toHaveBeenCalledWith(
      expect.objectContaining({
        caseOptions: expect.objectContaining({
          sortField: 'title.keyword',
          sortOrder: 'desc',
          page: 2,
          perPage: 5,
        }),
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
