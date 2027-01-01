/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_OBSERVABLES_FIND_TYPE_KEYS,
  MAX_STORED_OBSERVABLES_PER_CASE,
} from '../../../common/constants';
import type { Observable } from '../../../common/types/domain';
import { Operations } from '../../authorization';
import { mockCases } from '../../mocks';
import { getSortValues } from '../../services/observables/utils';
import { createCasesClientMock, createCasesClientMockArgs } from '../mocks';
import { getAllObservables } from './get_all_observables';

const clientArgs = createCasesClientMockArgs();
const casesClient = createCasesClientMock();
const {
  authorization,
  logger,
  services: { caseService, observableService },
} = clientArgs;
const { getter } = observableService;

const IPV4 = 'observable-type-ipv4';
const HOSTNAME = 'observable-type-hostname';
const CASE_ID = mockCases[0].id;

const observable = (id: string, typeKey: string, value: string, createdAt: string): Observable => ({
  id,
  typeKey,
  value,
  description: null,
  createdAt,
  updatedAt: null,
});

const caseWithField = (fieldObservables: Observable[]) => ({
  ...mockCases[0],
  attributes: { ...mockCases[0].attributes, observables: fieldObservables },
});

const ids = (observables: Observable[]) => observables.map(({ id }) => id);

/** A page of `cases-observables` objects as `findPage` returns it. */
const pageOf = (observables: Observable[], total = observables.length) => ({
  items: observables.map((item) => ({
    observable: item,
    sort: getSortValues(item, 'createdAt'),
  })),
  total,
});

describe('getAllObservables', () => {
  const fieldObservables = [
    observable('field-1', IPV4, '10.0.0.1', '2026-11-01T00:00:00.000Z'),
    observable('field-2', HOSTNAME, 'host-b', '2026-11-03T00:00:00.000Z'),
  ];
  const typeObservables = [
    observable('type-1', HOSTNAME, 'host-a', '2026-11-02T00:00:00.000Z'),
    observable('type-2', IPV4, '10.0.0.2', '2026-11-04T00:00:00.000Z'),
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    caseService.getCase.mockResolvedValue(caseWithField(fieldObservables));
    getter.findPage.mockResolvedValue(pageOf(typeObservables));
  });

  it('authorizes finding the observables of the case owner', async () => {
    await getAllObservables({ caseId: CASE_ID }, clientArgs, casesClient);

    expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
      operation: Operations.findObservables,
      entities: [{ id: CASE_ID, owner: mockCases[0].attributes.owner }],
    });
  });

  it('does not read the type when the user may not read the case', async () => {
    authorization.ensureAuthorized.mockRejectedValueOnce(new Error('Unauthorized'));

    await expect(getAllObservables({ caseId: CASE_ID }, clientArgs, casesClient)).rejects.toThrow(
      'Unauthorized'
    );
    expect(getter.findPage).not.toHaveBeenCalled();
  });

  it('fails when the case does not exist', async () => {
    caseService.getCase.mockRejectedValueOnce(new Error('Saved object [cases/missing] not found'));

    await expect(getAllObservables({ caseId: 'missing' }, clientArgs, casesClient)).rejects.toThrow(
      'Failed to get all observables of case id: missing'
    );
    expect(getter.findPage).not.toHaveBeenCalled();
  });

  it('returns the observables of both stores oldest first', async () => {
    const result = await getAllObservables({ caseId: CASE_ID }, clientArgs, casesClient);

    expect(ids(result)).toEqual(['field-1', 'type-1', 'field-2', 'type-2']);
    expect(getter.findPage).toHaveBeenCalledWith({
      caseId: CASE_ID,
      perPage: MAX_STORED_OBSERVABLES_PER_CASE,
      sortField: 'createdAt',
      sortOrder: 'asc',
      typeKeys: undefined,
    });
  });

  it('breaks ties on created time by type key, value, and ID', async () => {
    const createdAt = '2026-11-01T00:00:00.000Z';
    caseService.getCase.mockResolvedValue(
      caseWithField([
        observable('field-b', IPV4, '10.0.0.1', createdAt),
        observable('field-c', IPV4, '10.0.0.0', createdAt),
      ])
    );
    getter.findPage.mockResolvedValue(
      pageOf([
        observable('type-a', IPV4, '10.0.0.1', createdAt),
        observable('type-d', HOSTNAME, 'host-a', createdAt),
      ])
    );

    const result = await getAllObservables({ caseId: CASE_ID }, clientArgs, casesClient);

    expect(ids(result)).toEqual(['type-d', 'field-c', 'field-b', 'type-a']);
  });

  it('returns only the observables of the type keys from both stores', async () => {
    getter.findPage.mockResolvedValue(pageOf([typeObservables[1]]));

    const result = await getAllObservables(
      { caseId: CASE_ID, typeKeys: [IPV4] },
      clientArgs,
      casesClient
    );

    expect(ids(result)).toEqual(['field-1', 'type-2']);
    expect(getter.findPage).toHaveBeenCalledWith({
      caseId: CASE_ID,
      perPage: MAX_STORED_OBSERVABLES_PER_CASE,
      sortField: 'createdAt',
      sortOrder: 'asc',
      typeKeys: [IPV4],
    });
  });

  it('reads every type when the type keys are empty', async () => {
    const result = await getAllObservables(
      { caseId: CASE_ID, typeKeys: [] },
      clientArgs,
      casesClient
    );

    expect(ids(result)).toEqual(['field-1', 'type-1', 'field-2', 'type-2']);
  });

  it('returns no observables when the case holds none', async () => {
    caseService.getCase.mockResolvedValue(caseWithField([]));
    getter.findPage.mockResolvedValue(pageOf([]));

    await expect(getAllObservables({ caseId: CASE_ID }, clientArgs, casesClient)).resolves.toEqual(
      []
    );
  });

  it('warns when the case holds more observables than the limit', async () => {
    getter.findPage.mockResolvedValue(pageOf(typeObservables, MAX_STORED_OBSERVABLES_PER_CASE));

    const result = await getAllObservables({ caseId: CASE_ID }, clientArgs, casesClient);

    expect(result).toHaveLength(4);
    expect(logger.warn).toHaveBeenCalledWith(
      `Case ${CASE_ID} holds ${
        MAX_STORED_OBSERVABLES_PER_CASE + fieldObservables.length
      } observables, more than the limit of ${MAX_STORED_OBSERVABLES_PER_CASE}. Returning the oldest ${MAX_STORED_OBSERVABLES_PER_CASE}.`
    );
  });

  it('returns the oldest of both stores when the case holds more than the limit', async () => {
    const oldestInType = Array.from({ length: MAX_STORED_OBSERVABLES_PER_CASE }, (_, i) =>
      observable(
        `type-${i}`,
        IPV4,
        `10.0.${Math.floor(i / 250)}.${i % 250}`,
        new Date(Date.UTC(2026, 9, 1) + i * 1000).toISOString()
      )
    );
    caseService.getCase.mockResolvedValue(
      caseWithField([
        observable('field-newer', HOSTNAME, 'host-new', '2026-12-01T00:00:00.000Z'),
        observable('field-older', HOSTNAME, 'host-old', '2026-09-01T00:00:00.000Z'),
      ])
    );
    getter.findPage.mockResolvedValue(pageOf(oldestInType, MAX_STORED_OBSERVABLES_PER_CASE + 1));

    const result = await getAllObservables({ caseId: CASE_ID }, clientArgs, casesClient);

    // The newer field observable does not push out an older object of the type.
    expect(result).toHaveLength(MAX_STORED_OBSERVABLES_PER_CASE);
    expect(result[0].id).toBe('field-older');
    expect(result[result.length - 1].id).toBe(`type-${MAX_STORED_OBSERVABLES_PER_CASE - 2}`);
    expect(ids(result)).not.toContain('field-newer');
  });

  it('does not warn when it returns every observable', async () => {
    await getAllObservables({ caseId: CASE_ID }, clientArgs, casesClient);

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it(`rejects more than ${MAX_OBSERVABLES_FIND_TYPE_KEYS} type keys`, async () => {
    await expect(
      getAllObservables(
        {
          caseId: CASE_ID,
          typeKeys: Array.from({ length: MAX_OBSERVABLES_FIND_TYPE_KEYS + 1 }, (_, i) => `t-${i}`),
        },
        clientArgs,
        casesClient
      )
    ).rejects.toThrow(`Too big: expected array to have <=${MAX_OBSERVABLES_FIND_TYPE_KEYS} items`);
    expect(caseService.getCase).not.toHaveBeenCalled();
  });

  describe('in common with another case', () => {
    const OTHER_CASE_ID = 'other-case';
    const CUSTOM = 'custom-type';
    const DELETED = 'deleted-type';

    const otherCase = (fieldKeys: Array<[string, string]>) => ({
      ...mockCases[1],
      id: OTHER_CASE_ID,
      attributes: {
        ...mockCases[0].attributes,
        observables: fieldKeys.map(([typeKey, value], index) =>
          observable(`other-field-${index}`, typeKey, value, '2026-10-01T00:00:00.000Z')
        ),
      },
    });

    const holdCases = (
      fieldOfTheCase: Observable[],
      otherFieldKeys: Array<[string, string]>,
      otherTypeKeys: Array<[string, string]>
    ) => {
      caseService.getCase.mockImplementation(async ({ id }) =>
        id === OTHER_CASE_ID ? otherCase(otherFieldKeys) : caseWithField(fieldOfTheCase)
      );
      getter.getKeysForCase.mockResolvedValue(
        otherTypeKeys.map(([typeKey, value]) => ({ typeKey, value }))
      );
    };

    /** Serves `findPage` from `stored`, filtered as Elasticsearch filters it. */
    const holdInType = (stored: Observable[]) => {
      getter.findPage.mockImplementation(async ({ typeKeys, keys }) =>
        pageOf(
          stored.filter(
            ({ typeKey, value }) =>
              (typeKeys == null || typeKeys.length === 0 || typeKeys.includes(typeKey)) &&
              (keys == null || keys.some((key) => key.typeKey === typeKey && key.value === value))
          )
        )
      );
    };

    const getInCommon = (params: { typeKeys?: string[] } = {}) =>
      getAllObservables(
        { caseId: CASE_ID, inCommonWithCaseId: OTHER_CASE_ID, ...params },
        clientArgs,
        casesClient
      );

    beforeEach(() => {
      casesClient.configure.get = jest
        .fn()
        .mockResolvedValue([{ observableTypes: [{ key: CUSTOM, label: 'Custom' }] }]);
      // field-1 through the other case's field, type-1 through its objects.
      holdCases(
        fieldObservables,
        [
          [IPV4, '10.0.0.1'],
          [HOSTNAME, 'host-c'],
        ],
        [
          [HOSTNAME, 'host-a'],
          [IPV4, '10.0.0.9'],
          [DELETED, 'gone'],
        ]
      );
      holdInType(typeObservables);
    });

    it('authorizes reading both cases before reading the observables of either', async () => {
      authorization.ensureAuthorized.mockRejectedValueOnce(new Error('Unauthorized'));

      await expect(getInCommon()).rejects.toThrow('Unauthorized');

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        operation: Operations.findObservables,
        entities: [
          { id: CASE_ID, owner: mockCases[0].attributes.owner },
          { id: OTHER_CASE_ID, owner: mockCases[0].attributes.owner },
        ],
      });
      expect(getter.getKeysForCase).not.toHaveBeenCalled();
      expect(getter.findPage).not.toHaveBeenCalled();
    });

    it('returns the observables of both stores whose type key and value the other case holds, oldest first', async () => {
      const result = await getInCommon();

      expect(ids(result)).toEqual(['field-1', 'type-1']);
      expect(getter.getKeysForCase).toHaveBeenCalledWith(OTHER_CASE_ID);
      expect(getter.findPage).toHaveBeenCalledWith({
        caseId: CASE_ID,
        perPage: MAX_STORED_OBSERVABLES_PER_CASE,
        sortField: 'createdAt',
        sortOrder: 'asc',
        typeKeys: undefined,
        keys: [
          { typeKey: IPV4, value: '10.0.0.1' },
          { typeKey: HOSTNAME, value: 'host-c' },
          { typeKey: HOSTNAME, value: 'host-a' },
          { typeKey: IPV4, value: '10.0.0.9' },
        ],
      });
    });

    it('matches the type key and the value exactly', async () => {
      holdCases(fieldObservables, [[HOSTNAME, '10.0.0.1']], [[HOSTNAME, 'Host-A']]);

      await expect(getInCommon()).resolves.toEqual([]);
    });

    it('leaves out observables of types the owner no longer configures', async () => {
      holdCases(
        [
          observable('field-custom', CUSTOM, 'shared', '2026-11-01T00:00:00.000Z'),
          observable('field-deleted', DELETED, 'shared', '2026-11-02T00:00:00.000Z'),
        ],
        [
          [CUSTOM, 'shared'],
          [DELETED, 'shared'],
        ],
        [[DELETED, 'stored']]
      );
      holdInType([observable('type-deleted', DELETED, 'stored', '2026-11-03T00:00:00.000Z')]);

      const result = await getInCommon();

      expect(ids(result)).toEqual(['field-custom']);
      expect(casesClient.configure.get).toHaveBeenCalledWith({
        owner: mockCases[0].attributes.owner,
      });
    });

    it('returns only the observables in common of the type keys', async () => {
      const result = await getInCommon({ typeKeys: [HOSTNAME] });

      expect(ids(result)).toEqual(['type-1']);
    });

    it('returns nothing when the other case holds no observable of a configured type', async () => {
      holdCases(fieldObservables, [[DELETED, '10.0.0.1']], []);

      await expect(getInCommon()).resolves.toEqual([]);
      expect(getter.findPage).toHaveBeenCalledWith(expect.objectContaining({ keys: [] }));
    });

    it('fails, rather than return nothing, when the configured types cannot be read', async () => {
      casesClient.configure.get = jest.fn().mockRejectedValue(new Error('Configuration failed'));

      await expect(getInCommon()).rejects.toThrow('Configuration failed');
      expect(getter.findPage).not.toHaveBeenCalled();
    });

    it('fails when the other case does not exist', async () => {
      caseService.getCase.mockImplementation(async ({ id }) => {
        if (id === OTHER_CASE_ID) {
          throw new Error(`Saved object [cases/${OTHER_CASE_ID}] not found`);
        }
        return caseWithField(fieldObservables);
      });

      await expect(getInCommon()).rejects.toThrow(
        `Saved object [cases/${OTHER_CASE_ID}] not found`
      );
      expect(authorization.ensureAuthorized).not.toHaveBeenCalled();
      expect(getter.findPage).not.toHaveBeenCalled();
    });
  });
});
