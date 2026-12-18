/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_OBSERVABLE_IDS_IN_ERROR,
  MAX_OBSERVABLES_PER_EVENT,
  OBSERVABLE_ID_MAX_LENGTH,
} from '../../../common/constants';
import type { CasesClient } from '../../client';
import { bulkDeleteObservablesStepDefinition } from './bulk_delete_observables';
import { createStepHandlerContext } from './test_utils';

const createContext = (input: unknown) =>
  createStepHandlerContext({ input, stepType: 'cases.bulkDeleteObservables' });

const validInput = {
  case_id: 'case-1',
  observable_ids: ['obs-1', 'obs-2'],
};

describe('bulkDeleteObservablesStepDefinition', () => {
  it('creates expected step definition structure', () => {
    const getCasesClient = jest.fn();
    const definition = bulkDeleteObservablesStepDefinition(getCasesClient);

    expect(definition.id).toBe('cases.bulkDeleteObservables');
    expect(typeof definition.handler).toBe('function');
    expect(definition.inputSchema.safeParse(validInput).success).toBe(true);
  });

  it('rejects an empty observable_ids array', () => {
    const definition = bulkDeleteObservablesStepDefinition(jest.fn());

    expect(
      definition.inputSchema.safeParse({ case_id: 'case-1', observable_ids: [] }).success
    ).toBe(false);
  });

  it('rejects blank observable_ids values', () => {
    const definition = bulkDeleteObservablesStepDefinition(jest.fn());

    expect(
      definition.inputSchema.safeParse({ case_id: 'case-1', observable_ids: [''] }).success
    ).toBe(false);
  });

  it('rejects omitted or null observable_ids', () => {
    const definition = bulkDeleteObservablesStepDefinition(jest.fn());

    expect(definition.inputSchema.safeParse({ case_id: 'case-1' }).success).toBe(false);
    expect(
      definition.inputSchema.safeParse({ case_id: 'case-1', observable_ids: null }).success
    ).toBe(false);
  });

  it('rejects an observable_ids value longer than OBSERVABLE_ID_MAX_LENGTH', () => {
    const definition = bulkDeleteObservablesStepDefinition(jest.fn());

    expect(
      definition.inputSchema.safeParse({
        case_id: 'case-1',
        observable_ids: ['x'.repeat(OBSERVABLE_ID_MAX_LENGTH + 1)],
      }).success
    ).toBe(false);
  });

  it('accepts as many observable_ids as one event carries, and no more', () => {
    const definition = bulkDeleteObservablesStepDefinition(jest.fn());

    expect(
      definition.inputSchema.safeParse({
        case_id: 'case-1',
        observable_ids: new Array(MAX_OBSERVABLES_PER_EVENT).fill('obs-id'),
      }).success
    ).toBe(true);
    expect(
      definition.inputSchema.safeParse({
        case_id: 'case-1',
        observable_ids: new Array(MAX_OBSERVABLES_PER_EVENT + 1).fill('obs-id'),
      }).success
    ).toBe(false);
  });

  it('calls cases.bulkDeleteObservables with correct params and echoes identifiers', async () => {
    const bulkDeleteObservables = jest.fn().mockResolvedValue(undefined);
    const getCasesClient = jest.fn().mockResolvedValue({
      cases: { bulkDeleteObservables },
    } as unknown as CasesClient);
    const definition = bulkDeleteObservablesStepDefinition(getCasesClient);

    const result = await definition.handler(createContext(validInput));

    expect(bulkDeleteObservables).toHaveBeenCalledWith({
      caseId: 'case-1',
      observableIds: ['obs-1', 'obs-2'],
    });
    expect(result).toEqual({
      output: { case_id: 'case-1', observable_ids: ['obs-1', 'obs-2'] },
    });
  });

  it('returns error when cases.bulkDeleteObservables throws', async () => {
    const bulkDeleteObservables = jest.fn().mockRejectedValue(new Error('observable not found'));
    const getCasesClient = jest.fn().mockResolvedValue({
      cases: { bulkDeleteObservables },
    } as unknown as CasesClient);
    const definition = bulkDeleteObservablesStepDefinition(getCasesClient);

    const result = await definition.handler(createContext(validInput));

    expect(result.error).toEqual(
      expect.objectContaining({
        message:
          'Observables could not be deleted on case "case-1": obs-1, obs-2. Reason: observable not found',
      })
    );
  });

  it('names the first requested ids and counts the rest when the delete fails', async () => {
    const bulkDeleteObservables = jest.fn().mockRejectedValue(new Error('observable not found'));
    const getCasesClient = jest.fn().mockResolvedValue({
      cases: { bulkDeleteObservables },
    } as unknown as CasesClient);
    const definition = bulkDeleteObservablesStepDefinition(getCasesClient);
    const observableIds = Array.from(
      { length: MAX_OBSERVABLE_IDS_IN_ERROR + 2 },
      (_, i) => `obs-${i}`
    );

    const result = await definition.handler(
      createContext({ case_id: 'case-1', observable_ids: observableIds })
    );

    expect(result.error?.message).toBe(
      `Observables could not be deleted on case "case-1": ${observableIds
        .slice(0, MAX_OBSERVABLE_IDS_IN_ERROR)
        .join(', ')} and 2 more. Reason: observable not found`
    );
  });
});
