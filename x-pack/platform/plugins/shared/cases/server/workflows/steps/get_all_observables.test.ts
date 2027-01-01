/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { Observable } from '../../../common/types/domain';
import type { CasesClient } from '../../client';
import { getAllObservablesStepDefinition } from './get_all_observables';
import { createStepHandlerContext } from './test_utils';

const createContext = (input: unknown) =>
  createStepHandlerContext({ input, stepType: 'cases.getAllObservables' });

const createObservable = (id: string, typeKey: string, value: string): Observable => ({
  id,
  typeKey,
  value,
  description: null,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: null,
});

const ipObservable = createObservable('obs-ip', 'observable-type-ipv4', '10.0.0.1');
const hostObservable = createObservable('obs-host', 'observable-type-hostname', 'host-1');

const setup = (getAllObservables: jest.Mock) => {
  const getCasesClient = jest.fn().mockResolvedValue({
    cases: { getAllObservables },
  } as unknown as CasesClient);

  return { definition: getAllObservablesStepDefinition(getCasesClient), getCasesClient };
};

describe('getAllObservablesStepDefinition', () => {
  it('creates the expected step definition', () => {
    const { definition } = setup(jest.fn());

    expect(definition.id).toBe('cases.getAllObservables');
    expect(typeof definition.handler).toBe('function');
  });

  it('returns every observable of the case in the order the client returns them', async () => {
    const getAllObservables = jest.fn().mockResolvedValue([hostObservable, ipObservable]);
    const { definition } = setup(getAllObservables);

    const result = await definition.handler(createContext({ case_id: 'case-1' }));

    expect(getAllObservables).toHaveBeenCalledWith({ caseId: 'case-1', typeKeys: undefined });
    expect(result).toEqual({ output: { observables: [hostObservable, ipObservable] } });
  });

  it('passes the type keys to the client', async () => {
    const getAllObservables = jest.fn().mockResolvedValue([ipObservable]);
    const { definition } = setup(getAllObservables);

    const result = await definition.handler(
      createContext({ case_id: 'case-1', type_keys: ['observable-type-ipv4'] })
    );

    expect(getAllObservables).toHaveBeenCalledWith({
      caseId: 'case-1',
      typeKeys: ['observable-type-ipv4'],
    });
    expect(result).toEqual({ output: { observables: [ipObservable] } });
  });

  it('passes the case to share observables with to the client', async () => {
    const getAllObservables = jest.fn().mockResolvedValue([ipObservable]);
    const { definition } = setup(getAllObservables);

    const result = await definition.handler(
      createContext({
        case_id: 'case-1',
        type_keys: ['observable-type-ipv4'],
        in_common_with_case_id: 'case-2',
      })
    );

    expect(getAllObservables).toHaveBeenCalledWith({
      caseId: 'case-1',
      typeKeys: ['observable-type-ipv4'],
      inCommonWithCaseId: 'case-2',
    });
    expect(result).toEqual({ output: { observables: [ipObservable] } });
  });

  it('returns no observables when the case holds none', async () => {
    const getAllObservables = jest.fn().mockResolvedValue([]);
    const { definition } = setup(getAllObservables);

    const result = await definition.handler(createContext({ case_id: 'case-1' }));

    expect(result).toEqual({ output: { observables: [] } });
  });

  it('returns an error without reading the case when type_keys renders to an empty list', async () => {
    const getAllObservables = jest.fn();
    const { definition, getCasesClient } = setup(getAllObservables);

    const result = await definition.handler(createContext({ case_id: 'case-1', type_keys: [] }));

    expect(result).toHaveProperty('error');
    expect(result).not.toHaveProperty('output');
    expect(getCasesClient).not.toHaveBeenCalled();
    expect(getAllObservables).not.toHaveBeenCalled();
  });

  it('returns an error without reading the case when in_common_with_case_id renders to nothing', async () => {
    const getAllObservables = jest.fn();
    const { definition, getCasesClient } = setup(getAllObservables);

    const result = await definition.handler(
      createContext({ case_id: 'case-1', in_common_with_case_id: '' })
    );

    expect(result).toHaveProperty('error');
    expect(result).not.toHaveProperty('output');
    expect(getCasesClient).not.toHaveBeenCalled();
    expect(getAllObservables).not.toHaveBeenCalled();
  });

  // The engine renders `${{ x | default: [] }}`, and a path that does not exist, to undefined.
  it.each(['type_keys', 'in_common_with_case_id'])(
    'returns an error without reading the case when the template of %s renders to undefined',
    async (inputName) => {
      const getAllObservables = jest.fn();
      const { definition, getCasesClient } = setup(getAllObservables);

      const result = await definition.handler(
        createStepHandlerContext({
          input: { case_id: 'case-1', [inputName]: undefined },
          stepType: 'cases.getAllObservables',
          overrides: {
            rawInput: { case_id: 'case-1', [inputName]: '${{ steps.missing.output.value }}' },
          },
        })
      );

      expect(result).toEqual({
        error: new Error(
          `"${inputName}" is set, but its template rendered to nothing. Remove it to read the observables without this filter.`
        ),
      });
      expect(getCasesClient).not.toHaveBeenCalled();
      expect(getAllObservables).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['cannot read the case', Boom.forbidden('Unauthorized to find case observables')],
    ['the case does not exist', Boom.notFound('Saved object [cases/case-1] not found')],
  ])('returns an error and no output when the workflow %s', async (_, clientError) => {
    const getAllObservables = jest.fn().mockRejectedValue(clientError);
    const { definition } = setup(getAllObservables);

    const result = await definition.handler(createContext({ case_id: 'case-1' }));

    expect(result).toEqual({ error: clientError });
    expect(result).not.toHaveProperty('output');
  });
});
