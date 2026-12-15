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
import { createCasesClientMockArgs } from '../mocks';
import { getAllObservables } from './get_all_observables';

const clientArgs = createCasesClientMockArgs();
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
    getter.findOldestForCase.mockResolvedValue({
      observables: typeObservables,
      total: typeObservables.length,
    });
  });

  it('authorizes finding the observables of the case owner', async () => {
    await getAllObservables({ caseId: CASE_ID }, clientArgs);

    expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
      operation: Operations.findObservables,
      entities: [{ id: CASE_ID, owner: mockCases[0].attributes.owner }],
    });
  });

  it('does not read the type when the user may not read the case', async () => {
    authorization.ensureAuthorized.mockRejectedValueOnce(new Error('Unauthorized'));

    await expect(getAllObservables({ caseId: CASE_ID }, clientArgs)).rejects.toThrow(
      'Unauthorized'
    );
    expect(getter.findOldestForCase).not.toHaveBeenCalled();
  });

  it('fails when the case does not exist', async () => {
    caseService.getCase.mockRejectedValueOnce(new Error('Saved object [cases/missing] not found'));

    await expect(getAllObservables({ caseId: 'missing' }, clientArgs)).rejects.toThrow(
      'Failed to get all observables of case id: missing'
    );
    expect(getter.findOldestForCase).not.toHaveBeenCalled();
  });

  it('returns the observables of both stores oldest first', async () => {
    const result = await getAllObservables({ caseId: CASE_ID }, clientArgs);

    expect(ids(result)).toEqual(['field-1', 'type-1', 'field-2', 'type-2']);
    expect(getter.findOldestForCase).toHaveBeenCalledWith({
      caseId: CASE_ID,
      size: MAX_STORED_OBSERVABLES_PER_CASE,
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
    getter.findOldestForCase.mockResolvedValue({
      observables: [
        observable('type-a', IPV4, '10.0.0.1', createdAt),
        observable('type-d', HOSTNAME, 'host-a', createdAt),
      ],
      total: 2,
    });

    const result = await getAllObservables({ caseId: CASE_ID }, clientArgs);

    expect(ids(result)).toEqual(['type-d', 'field-c', 'field-b', 'type-a']);
  });

  it('returns only the observables of the type keys from both stores', async () => {
    getter.findOldestForCase.mockResolvedValue({ observables: [typeObservables[1]], total: 1 });

    const result = await getAllObservables({ caseId: CASE_ID, typeKeys: [IPV4] }, clientArgs);

    expect(ids(result)).toEqual(['field-1', 'type-2']);
    expect(getter.findOldestForCase).toHaveBeenCalledWith({
      caseId: CASE_ID,
      size: MAX_STORED_OBSERVABLES_PER_CASE,
      typeKeys: [IPV4],
    });
  });

  it('reads every type when the type keys are empty', async () => {
    const result = await getAllObservables({ caseId: CASE_ID, typeKeys: [] }, clientArgs);

    expect(ids(result)).toEqual(['field-1', 'type-1', 'field-2', 'type-2']);
  });

  it('returns no observables when the case holds none', async () => {
    caseService.getCase.mockResolvedValue(caseWithField([]));
    getter.findOldestForCase.mockResolvedValue({ observables: [], total: 0 });

    await expect(getAllObservables({ caseId: CASE_ID }, clientArgs)).resolves.toEqual([]);
  });

  it('warns when the case holds more observables than the limit', async () => {
    getter.findOldestForCase.mockResolvedValue({
      observables: typeObservables,
      total: MAX_STORED_OBSERVABLES_PER_CASE,
    });

    const result = await getAllObservables({ caseId: CASE_ID }, clientArgs);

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
    getter.findOldestForCase.mockResolvedValue({
      observables: oldestInType,
      total: MAX_STORED_OBSERVABLES_PER_CASE + 1,
    });

    const result = await getAllObservables({ caseId: CASE_ID }, clientArgs);

    // The newer field observable does not push out an older object of the type.
    expect(result).toHaveLength(MAX_STORED_OBSERVABLES_PER_CASE);
    expect(result[0].id).toBe('field-older');
    expect(result[result.length - 1].id).toBe(`type-${MAX_STORED_OBSERVABLES_PER_CASE - 2}`);
    expect(ids(result)).not.toContain('field-newer');
  });

  it('does not warn when it returns every observable', async () => {
    await getAllObservables({ caseId: CASE_ID }, clientArgs);

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it(`rejects more than ${MAX_OBSERVABLES_FIND_TYPE_KEYS} type keys`, async () => {
    await expect(
      getAllObservables(
        {
          caseId: CASE_ID,
          typeKeys: Array.from({ length: MAX_OBSERVABLES_FIND_TYPE_KEYS + 1 }, (_, i) => `t-${i}`),
        },
        clientArgs
      )
    ).rejects.toThrow();
    expect(caseService.getCase).not.toHaveBeenCalled();
  });
});
