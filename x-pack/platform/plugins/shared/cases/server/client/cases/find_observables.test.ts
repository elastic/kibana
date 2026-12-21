/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_OBSERVABLE_VALUE_LENGTH } from '../../../common/constants';
import type { FindObservablesRequest } from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';
import { buildIncludesIgnoringCase } from '../../../common/observables/includes_ignoring_case';
import { Operations } from '../../authorization';
import type { CaseError } from '../../common/error';
import { mockCases } from '../../mocks';
import type { FindObservablesPageArgs, ObservableSortValues } from '../../services/observables';
import { compareIds, compareSortValues, getSortValues } from '../../services/observables/utils';
import { createCasesClientMock, createCasesClientMockArgs } from '../mocks';
import { findObservables } from './find_observables';

const clientArgs = createCasesClientMockArgs();
const casesClient = createCasesClientMock();
const {
  authorization,
  services: { caseService, observableService },
} = clientArgs;
const { getter } = observableService;

const IPV4 = 'observable-type-ipv4';
const HOSTNAME = 'observable-type-hostname';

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

/**
 * Serves `findPage` from `stored` the way Elasticsearch does: filtered, sorted, after
 * `searchAfter`, with the sort values of each hit and a value too long to index sorting as missing.
 */
const holdInType = (stored: Observable[]) => {
  getter.findPage.mockImplementation(
    async ({
      perPage,
      searchAfter,
      afterTieId,
      sortField,
      sortOrder,
      typeKeys,
      search,
      keys,
    }: FindObservablesPageArgs) => {
      const sortValuesOf = (item: Observable): ObservableSortValues =>
        getSortValues(item, sortField).map((sortValue) =>
          typeof sortValue === 'string' && sortValue.length > MAX_OBSERVABLE_VALUE_LENGTH
            ? null
            : sortValue
        );
      const includesSearch =
        search != null && search.length > 0 ? buildIncludesIgnoringCase(search) : undefined;
      const matches = stored.filter(
        ({ typeKey, value }) =>
          (keys == null || keys.some((key) => key.typeKey === typeKey && key.value === value)) &&
          (typeKeys == null || typeKeys.length === 0 || typeKeys.includes(typeKey)) &&
          (includesSearch == null ||
            (value.length <= MAX_OBSERVABLE_VALUE_LENGTH && includesSearch(value)))
      );
      const sorted = matches
        .map((item) => ({ observable: item, sort: sortValuesOf(item) }))
        .sort(
          (a, b) =>
            compareSortValues(a.sort, b.sort, sortOrder) ||
            compareIds(a.observable.id, b.observable.id)
        );

      return {
        items: sorted
          .filter(({ sort, observable: { id } }) => {
            if (searchAfter == null) return true;
            const compared = compareSortValues(sort, searchAfter, sortOrder);
            return (
              compared > 0 ||
              (compared === 0 && afterTieId != null && compareIds(id, afterTieId) > 0)
            );
          })
          .slice(0, perPage),
        total: matches.length,
      };
    }
  );
};

const findAll = async (params: FindObservablesRequest): Promise<Observable[]> => {
  const found: Observable[] = [];
  let cursor: string | undefined;

  do {
    const page = await findObservables(
      mockCases[0].id,
      { ...params, cursor },
      clientArgs,
      casesClient
    );
    found.push(...page.observables);
    cursor = page.cursor ?? undefined;
  } while (cursor != null);

  return found;
};

const ids = (observables: Observable[]) => observables.map(({ id }) => id);

const statusCodeOf = async (promise: Promise<unknown>): Promise<number> => {
  try {
    await promise;
  } catch (error) {
    return (error as CaseError).boomify().output.statusCode;
  }
  throw new Error('Expected the request to fail');
};

describe('findObservables', () => {
  const fieldObservables = [
    observable('field-1', IPV4, '10.0.0.1', '2026-11-01T00:00:00.000Z'),
    observable('field-2', HOSTNAME, 'Host-B', '2026-11-03T00:00:00.000Z'),
    observable('field-3', IPV4, '10.0.0.5', '2026-11-05T00:00:00.000Z'),
  ];
  const typeObservables = [
    observable('type-1', HOSTNAME, 'host-a', '2026-11-02T00:00:00.000Z'),
    observable('type-2', IPV4, '10.0.0.2', '2026-11-04T00:00:00.000Z'),
    observable('type-3', HOSTNAME, 'host-c', '2026-11-06T00:00:00.000Z'),
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    caseService.getCase.mockResolvedValue(caseWithField(fieldObservables));
    holdInType(typeObservables);
  });

  it('authorizes reading the observables of the case owner', async () => {
    await findObservables(mockCases[0].id, {}, clientArgs, casesClient);

    expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
      operation: Operations.findObservables,
      entities: [{ id: mockCases[0].id, owner: mockCases[0].attributes.owner }],
    });
  });

  it('returns nothing when the user may not read the case', async () => {
    authorization.ensureAuthorized.mockRejectedValueOnce(new Error('Unauthorized'));

    await expect(findObservables(mockCases[0].id, {}, clientArgs, casesClient)).rejects.toThrow(
      'Unauthorized'
    );
    expect(getter.findPage).not.toHaveBeenCalled();
  });

  it('lists both stores newest first, 20 to a page, by default', async () => {
    const result = await findObservables(mockCases[0].id, {}, clientArgs, casesClient);

    expect(ids(result.observables)).toEqual([
      'type-3',
      'field-3',
      'type-2',
      'field-2',
      'type-1',
      'field-1',
    ]);
    expect(result).toEqual(expect.objectContaining({ total: 6, cursor: null }));
    expect(getter.findPage).toHaveBeenCalledWith({
      caseId: mockCases[0].id,
      perPage: 21,
      searchAfter: undefined,
      sortField: 'createdAt',
      sortOrder: 'desc',
      typeKeys: undefined,
      search: undefined,
    });
  });

  it('sorts by value with keywords in byte order, so uppercase comes first', async () => {
    const result = await findObservables(
      mockCases[0].id,
      { sortField: 'value', sortOrder: 'asc' },
      clientArgs,
      casesClient
    );

    expect(ids(result.observables)).toEqual([
      'field-1',
      'type-2',
      'field-3',
      'field-2',
      'type-1',
      'type-3',
    ]);
  });

  it.each([
    ['createdAt', 'asc'],
    ['createdAt', 'desc'],
    ['value', 'asc'],
    ['value', 'desc'],
    ['typeKey', 'asc'],
    ['typeKey', 'desc'],
  ] as const)(
    'pages by %s %s through every observable once, in the order of a single page',
    async (sortField, sortOrder) => {
      const onePage = await findObservables(
        mockCases[0].id,
        { sortField, sortOrder, perPage: 100 },
        clientArgs,
        casesClient
      );

      for (const perPage of [1, 2, 4]) {
        expect(ids(await findAll({ sortField, sortOrder, perPage }))).toEqual(
          ids(onePage.observables)
        );
      }
    }
  );

  it('pages through repeats in the case field and a field and type pair that tie on every sort value', async () => {
    const createdAt = '2026-11-01T00:00:00.000Z';
    caseService.getCase.mockResolvedValue(
      caseWithField([
        observable('field-b', IPV4, '10.0.0.1', createdAt),
        observable('field-a', IPV4, '10.0.0.1', createdAt),
      ])
    );
    holdInType([
      observable('type-b', IPV4, '10.0.0.1', createdAt),
      observable('type-a', IPV4, '10.0.0.1', createdAt),
    ]);

    for (const sortField of ['createdAt', 'value', 'typeKey'] as const) {
      expect(ids(await findAll({ sortField, sortOrder: 'asc', perPage: 1 }))).toEqual([
        'type-a',
        'type-b',
        'field-a',
        'field-b',
      ]);
    }
  });

  it.each(['asc', 'desc'] as const)(
    'puts objects whose values are too long to sort last when sorting by value %s, and pages past them',
    async (sortOrder) => {
      const longValue = `10.${'0'.repeat(MAX_OBSERVABLE_VALUE_LENGTH)}`;
      caseService.getCase.mockResolvedValue(
        caseWithField([observable('field-1', IPV4, '10.0.0.1', '2026-11-01T00:00:00.000Z')])
      );
      holdInType([
        observable('type-long-2', IPV4, `${longValue}2`, '2026-11-04T00:00:00.000Z'),
        observable('type-long-1', IPV4, `${longValue}1`, '2026-11-02T00:00:00.000Z'),
        observable('type-1', IPV4, '10.0.0.2', '2026-11-03T00:00:00.000Z'),
      ]);

      const found = ids(await findAll({ sortField: 'value', sortOrder, perPage: 1 }));

      expect(found).toEqual(
        sortOrder === 'asc'
          ? ['field-1', 'type-1', 'type-long-1', 'type-long-2']
          : ['type-1', 'field-1', 'type-long-1', 'type-long-2']
      );
    }
  );

  it('filters both stores by type and by part of the value, ignoring case, and counts the matches', async () => {
    const result = await findObservables(
      mockCases[0].id,
      { typeKeys: [HOSTNAME], search: 'HOST-' },
      clientArgs,
      casesClient
    );

    expect(ids(result.observables)).toEqual(['type-3', 'field-2', 'type-1']);
    expect(result.total).toBe(3);
    expect(getter.findPage).toHaveBeenCalledWith(
      expect.objectContaining({ typeKeys: [HOSTNAME], search: 'HOST-' })
    );
  });

  it('matches the search anywhere in the value, in both stores', async () => {
    const result = await findObservables(
      mockCases[0].id,
      { search: 'OST-' },
      clientArgs,
      casesClient
    );

    expect(ids(result.observables)).toEqual(['type-3', 'field-2', 'type-1']);
    expect(result.total).toBe(3);
    expect(getter.findPage).toHaveBeenCalledWith(expect.objectContaining({ search: 'OST-' }));
  });

  it('matches the case field one character at a time, as the case-insensitive search of the type does', async () => {
    caseService.getCase.mockResolvedValue(
      caseWithField([observable('field-greek', HOSTNAME, 'ΟΔΟΣΑ', '2026-11-01T00:00:00.000Z')])
    );
    holdInType([]);

    const result = await findObservables(
      mockCases[0].id,
      { search: 'ΔΟΣ' },
      clientArgs,
      casesClient
    );

    expect(ids(result.observables)).toEqual(['field-greek']);
  });

  it('treats an empty type list and an empty search as no filter', async () => {
    const result = await findObservables(
      mockCases[0].id,
      { typeKeys: [], search: '' },
      clientArgs,
      casesClient
    );

    expect(result.total).toBe(6);
  });

  it('returns a cursor only when another page follows', async () => {
    const firstPage = await findObservables(
      mockCases[0].id,
      { perPage: 5 },
      clientArgs,
      casesClient
    );
    const exactPage = await findObservables(
      mockCases[0].id,
      { perPage: 6 },
      clientArgs,
      casesClient
    );

    expect(firstPage.cursor).toEqual(expect.any(String));
    expect(exactPage.cursor).toBeNull();
  });

  it('passes the sort values of the last observable as the search_after of the next page', async () => {
    const { cursor } = await findObservables(
      mockCases[0].id,
      { perPage: 2, sortField: 'value', sortOrder: 'asc' },
      clientArgs,
      casesClient
    );

    await findObservables(
      mockCases[0].id,
      { perPage: 2, sortField: 'value', sortOrder: 'asc', cursor: cursor ?? undefined },
      clientArgs,
      casesClient
    );

    expect(getter.findPage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        searchAfter: ['10.0.0.2', IPV4, Date.parse('2026-11-04T00:00:00.000Z')],
      })
    );
  });

  it('rejects a cursor of another sort with a bad request', async () => {
    const { cursor } = await findObservables(
      mockCases[0].id,
      { perPage: 2, sortField: 'value', sortOrder: 'asc' },
      clientArgs,
      casesClient
    );

    expect(
      await statusCodeOf(
        findObservables(
          mockCases[0].id,
          { perPage: 2, sortField: 'value', sortOrder: 'desc', cursor: cursor ?? undefined },
          clientArgs,
          casesClient
        )
      )
    ).toBe(400);
  });

  it.each([
    ['is not base64 JSON', '%%%'],
    ['has the wrong shape', Buffer.from(JSON.stringify(['10.0.0.1'])).toString('base64')],
    [
      'has sort values of the wrong type',
      Buffer.from(
        JSON.stringify({
          sortField: 'createdAt',
          sortOrder: 'desc',
          values: ['2026-11-01T00:00:00.000Z', IPV4, '10.0.0.1'],
          store: 'field',
          id: 'field-1',
        })
      ).toString('base64'),
    ],
  ])('rejects a cursor that %s with a bad request', async (_description, cursor) => {
    expect(
      await statusCodeOf(findObservables(mockCases[0].id, { cursor }, clientArgs, casesClient))
    ).toBe(400);
  });

  it('rejects unknown parameters', async () => {
    await expect(
      findObservables(
        mockCases[0].id,
        { unknown: true } as unknown as FindObservablesRequest,
        clientArgs,
        casesClient
      )
    ).rejects.toThrow('Excess keys are not allowed');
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
      listedFieldObservables: Observable[],
      otherFieldKeys: Array<[string, string]>,
      otherTypeKeys: Array<[string, string]>
    ) => {
      caseService.getCase.mockImplementation(async ({ id }) =>
        id === OTHER_CASE_ID ? otherCase(otherFieldKeys) : caseWithField(listedFieldObservables)
      );
      getter.getKeysForCase.mockResolvedValue(
        otherTypeKeys.map(([typeKey, value]) => ({ typeKey, value }))
      );
    };

    beforeEach(() => {
      casesClient.configure.get = jest
        .fn()
        .mockResolvedValue([{ observableTypes: [{ key: CUSTOM, label: 'Custom' }] }]);
      // field-1 and type-3 through the other case's field, field-2 and type-2 through its objects.
      holdCases(
        fieldObservables,
        [
          [IPV4, '10.0.0.1'],
          [HOSTNAME, 'host-c'],
        ],
        [
          [HOSTNAME, 'Host-B'],
          [IPV4, '10.0.0.2'],
        ]
      );
    });

    it('authorizes reading both cases before reading the observables of either', async () => {
      authorization.ensureAuthorized.mockRejectedValueOnce(new Error('Unauthorized'));

      await expect(
        findObservables(
          mockCases[0].id,
          { inCommonWithCaseId: OTHER_CASE_ID },
          clientArgs,
          casesClient
        )
      ).rejects.toThrow('Unauthorized');

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        operation: Operations.findObservables,
        entities: [
          { id: mockCases[0].id, owner: mockCases[0].attributes.owner },
          { id: OTHER_CASE_ID, owner: mockCases[0].attributes.owner },
        ],
      });
      expect(getter.getKeysForCase).not.toHaveBeenCalled();
      expect(getter.findPage).not.toHaveBeenCalled();
    });

    it('lists the observables whose type key and value the other case holds, through either store, and counts them', async () => {
      const result = await findObservables(
        mockCases[0].id,
        { inCommonWithCaseId: OTHER_CASE_ID },
        clientArgs,
        casesClient
      );

      expect(ids(result.observables)).toEqual(['type-3', 'type-2', 'field-2', 'field-1']);
      expect(result).toEqual(expect.objectContaining({ total: 4, cursor: null }));
      expect(getter.getKeysForCase).toHaveBeenCalledWith(OTHER_CASE_ID);
      expect(getter.findPage).toHaveBeenCalledWith(
        expect.objectContaining({
          caseId: mockCases[0].id,
          keys: [
            { typeKey: IPV4, value: '10.0.0.1' },
            { typeKey: HOSTNAME, value: 'host-c' },
            { typeKey: HOSTNAME, value: 'Host-B' },
            { typeKey: IPV4, value: '10.0.0.2' },
          ],
        })
      );
    });

    it('matches the type key and the value exactly', async () => {
      holdCases(fieldObservables, [[HOSTNAME, 'host-b']], [[HOSTNAME, '10.0.0.5']]);

      const result = await findObservables(
        mockCases[0].id,
        { inCommonWithCaseId: OTHER_CASE_ID },
        clientArgs,
        casesClient
      );

      expect(result.observables).toEqual([]);
      expect(result.total).toBe(0);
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

      const result = await findObservables(
        mockCases[0].id,
        { inCommonWithCaseId: OTHER_CASE_ID },
        clientArgs,
        casesClient
      );

      expect(ids(result.observables)).toEqual(['field-custom']);
      expect(result.total).toBe(1);
      expect(casesClient.configure.get).toHaveBeenCalledWith({
        owner: mockCases[0].attributes.owner,
      });
    });

    it('returns nothing when the other case holds no observable of a configured type', async () => {
      holdCases(fieldObservables, [[DELETED, '10.0.0.1']], []);

      const result = await findObservables(
        mockCases[0].id,
        { inCommonWithCaseId: OTHER_CASE_ID },
        clientArgs,
        casesClient
      );

      expect(result).toEqual({ observables: [], total: 0, cursor: null });
      expect(getter.findPage).toHaveBeenCalledWith(expect.objectContaining({ keys: [] }));
    });

    it('fails, rather than list nothing, when the configured types cannot be read', async () => {
      casesClient.configure.get = jest.fn().mockRejectedValue(new Error('Configuration failed'));

      await expect(
        findObservables(
          mockCases[0].id,
          { inCommonWithCaseId: OTHER_CASE_ID },
          clientArgs,
          casesClient
        )
      ).rejects.toThrow('Configuration failed');
      expect(getter.findPage).not.toHaveBeenCalled();
    });

    it('still rejects a cursor of another sort when nothing is in common', async () => {
      const { cursor } = await findObservables(
        mockCases[0].id,
        { perPage: 1, sortField: 'value', sortOrder: 'asc' },
        clientArgs,
        casesClient
      );
      holdCases(fieldObservables, [], []);

      expect(
        await statusCodeOf(
          findObservables(
            mockCases[0].id,
            { inCommonWithCaseId: OTHER_CASE_ID, sortField: 'value', cursor: cursor ?? undefined },
            clientArgs,
            casesClient
          )
        )
      ).toBe(400);
    });

    it('filters the observables in common by type and value', async () => {
      const result = await findObservables(
        mockCases[0].id,
        { inCommonWithCaseId: OTHER_CASE_ID, typeKeys: [HOSTNAME], search: 'host-' },
        clientArgs,
        casesClient
      );

      expect(ids(result.observables)).toEqual(['type-3', 'field-2']);
      expect(result.total).toBe(2);
    });

    it('pages through every observable in common once, in the order of a single page', async () => {
      expect(ids(await findAll({ inCommonWithCaseId: OTHER_CASE_ID, perPage: 1 }))).toEqual([
        'type-3',
        'type-2',
        'field-2',
        'field-1',
      ]);
    });
  });
});
