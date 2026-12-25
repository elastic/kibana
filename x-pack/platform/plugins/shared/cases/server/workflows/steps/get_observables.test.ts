/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { Observable } from '../../../common/types/domain';
import type { CasesClient } from '../../client';
import { getObservablesStepDefinition } from './get_observables';
import { createStepHandlerContext } from './test_utils';

const createContext = (input: unknown) =>
  createStepHandlerContext({ input, stepType: 'cases.getObservables' });

const createObservable = (id: string, value: string): Observable => ({
  id,
  typeKey: 'observable-type-ipv4',
  value,
  description: null,
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: null,
});

const fieldObservable = createObservable('obs-field', '10.0.0.1');
const typeObservable = createObservable('obs-type', '10.0.0.2');

const setup = (bulkGetObservables: jest.Mock) => {
  const getCasesClient = jest.fn().mockResolvedValue({
    cases: { bulkGetObservables },
  } as unknown as CasesClient);

  return { definition: getObservablesStepDefinition(getCasesClient), getCasesClient };
};

describe('getObservablesStepDefinition', () => {
  it('creates the expected step definition', () => {
    const { definition } = setup(jest.fn());

    expect(definition.id).toBe('cases.getObservables');
    expect(typeof definition.handler).toBe('function');
  });

  it('reads the observables of the case by ID', async () => {
    const bulkGetObservables = jest.fn().mockResolvedValue([fieldObservable]);
    const { definition } = setup(bulkGetObservables);

    const result = await definition.handler(
      createContext({ case_id: 'case-1', observable_ids: ['obs-field'] })
    );

    expect(bulkGetObservables).toHaveBeenCalledWith({
      caseId: 'case-1',
      observableIds: ['obs-field'],
    });
    expect(result).toEqual({ output: { observables: [fieldObservable] } });
  });

  it('returns the observables in the order of the IDs and leaves out IDs the case does not hold', async () => {
    // The client lists the case field's observables first.
    const bulkGetObservables = jest.fn().mockResolvedValue([fieldObservable, typeObservable]);
    const { definition } = setup(bulkGetObservables);

    const result = await definition.handler(
      createContext({ case_id: 'case-1', observable_ids: ['obs-type', 'obs-missing', 'obs-field'] })
    );

    expect(result).toEqual({ output: { observables: [typeObservable, fieldObservable] } });
  });

  it('returns a repeated ID once', async () => {
    const bulkGetObservables = jest.fn().mockResolvedValue([typeObservable]);
    const { definition } = setup(bulkGetObservables);

    const result = await definition.handler(
      createContext({ case_id: 'case-1', observable_ids: ['obs-type', 'obs-type'] })
    );

    expect(result).toEqual({ output: { observables: [typeObservable] } });
  });

  it('returns no observables when the case holds none of the IDs', async () => {
    const bulkGetObservables = jest.fn().mockResolvedValue([]);
    const { definition } = setup(bulkGetObservables);

    const result = await definition.handler(
      createContext({ case_id: 'case-1', observable_ids: ['obs-missing'] })
    );

    expect(result).toEqual({ output: { observables: [] } });
  });

  it.each([
    ['cannot read the case', Boom.forbidden('Unauthorized to get case')],
    ['the case does not exist', Boom.notFound('Saved object [cases/case-1] not found')],
  ])('returns an error and no output when the workflow %s', async (_, clientError) => {
    const bulkGetObservables = jest.fn().mockRejectedValue(clientError);
    const { definition } = setup(bulkGetObservables);

    const result = await definition.handler(
      createContext({ case_id: 'case-1', observable_ids: ['obs-field'] })
    );

    expect(result).toEqual({ error: clientError });
    expect(result).not.toHaveProperty('output');
  });
});
