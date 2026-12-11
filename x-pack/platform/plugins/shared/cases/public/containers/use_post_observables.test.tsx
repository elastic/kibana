/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import * as api from './api';
import { useToasts } from '../common/lib/kibana';
import { usePostObservable } from './use_post_observables';
import { casesQueriesKeys } from './constants';
import { mockCase, mockObservables } from './mock';
import type { AddObservableRequest, BulkCreateObservablesResponse } from '../../common/types/api';
import { TestProviders, createTestQueryClient } from '../common/mock';

jest.mock('./api');
jest.mock('../common/lib/kibana');

const { useCasesConfig } = jest.requireMock('../common/lib/kibana');

const observableMock: AddObservableRequest = {
  observable: {
    typeKey: '80a3cc9b-500a-45fa-909a-b4f78751726c',
    value: 'test_value',
    description: '',
  },
};

const response = (
  overrides: Partial<BulkCreateObservablesResponse> = {}
): BulkCreateObservablesResponse => ({
  added: [],
  skipped_duplicates: [],
  skipped_over_limit: [],
  total_observables: 0,
  ...overrides,
});

describe('usePostObservables', () => {
  const addSuccess = jest.fn();
  const addWarning = jest.fn();
  const addError = jest.fn();

  (useToasts as jest.Mock).mockReturnValue({ addSuccess, addWarning, addError });

  const bulkCreateObservablesMock = jest.mocked(api.bulkCreateObservables);

  beforeEach(() => {
    jest.clearAllMocks();
    useCasesConfig.mockReturnValue({ observablesTypeWritesEnabled: false });
    bulkCreateObservablesMock.mockResolvedValue(
      response({ added: [mockObservables[0]], total_observables: 1 })
    );
  });

  const addObservable = () => {
    const { result } = renderHook(() => usePostObservable(mockCase.id), {
      wrapper: TestProviders,
    });

    act(() => {
      result.current.mutate(observableMock);
    });
  };

  it('adds the observable through the bulk create route', async () => {
    addObservable();

    await waitFor(() =>
      expect(bulkCreateObservablesMock).toHaveBeenCalledWith(mockCase.id, [
        observableMock.observable,
      ])
    );
  });

  it('invalidates the queries correctly', async () => {
    const queryClient = createTestQueryClient();
    const queryClientSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => usePostObservable(mockCase.id), {
      wrapper: (props) => <TestProviders {...props} queryClient={queryClient} />,
    });

    act(() => {
      result.current.mutate(observableMock);
    });

    await waitFor(() => expect(queryClientSpy).toHaveBeenCalledWith(casesQueriesKeys.caseView()));
  });

  it('shows a success toast when the observable is added', async () => {
    addObservable();

    await waitFor(() =>
      expect(addSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Observable created' })
      )
    );
    expect(addWarning).not.toHaveBeenCalled();
  });

  it('warns when the case already has the observable', async () => {
    bulkCreateObservablesMock.mockResolvedValue(
      response({ skipped_duplicates: [observableMock.observable], total_observables: 1 })
    );

    addObservable();

    await waitFor(() =>
      expect(addWarning).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Observable not added',
          text: 'The case already has an observable of this type with this value.',
        })
      )
    );
    expect(addSuccess).not.toHaveBeenCalled();
  });

  it.each([
    [false, '50'],
    [true, '10,000'],
  ])(
    'warns when the case is at its limit (observable type writes %s)',
    async (observablesTypeWritesEnabled, limit) => {
      useCasesConfig.mockReturnValue({ observablesTypeWritesEnabled });
      bulkCreateObservablesMock.mockResolvedValue(
        response({ skipped_over_limit: [observableMock.observable] })
      );

      addObservable();

      await waitFor(() =>
        expect(addWarning).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Observable not added',
            text: `The case reached its limit of ${limit} observables. Delete observables to make room for new ones.`,
          })
        )
      );
      expect(addSuccess).not.toHaveBeenCalled();
    }
  );

  it('refreshes the case view when the observable is skipped', async () => {
    const queryClient = createTestQueryClient();
    const queryClientSpy = jest.spyOn(queryClient, 'invalidateQueries');
    bulkCreateObservablesMock.mockResolvedValue(
      response({ skipped_duplicates: [observableMock.observable] })
    );
    const { result } = renderHook(() => usePostObservable(mockCase.id), {
      wrapper: (props) => <TestProviders {...props} queryClient={queryClient} />,
    });

    act(() => {
      result.current.mutate(observableMock);
    });

    await waitFor(() => expect(queryClientSpy).toHaveBeenCalledWith(casesQueriesKeys.caseView()));
  });

  it('shows a toast error when the api return an error', async () => {
    bulkCreateObservablesMock.mockRejectedValue(new Error('usePostObservables: Test error'));

    addObservable();

    await waitFor(() => expect(addError).toHaveBeenCalled());
    expect(addSuccess).not.toHaveBeenCalled();
    expect(addWarning).not.toHaveBeenCalled();
  });
});
