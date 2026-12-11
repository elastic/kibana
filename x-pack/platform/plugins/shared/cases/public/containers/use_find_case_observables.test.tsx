/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import * as api from './api';
import { useCasesConfig, useToasts } from '../common/lib/kibana/hooks';
import { useRefreshCaseViewPage } from '../components/case_view/use_on_refresh_case_view_page';
import { useFindCaseObservables } from './use_find_case_observables';
import { mockCase } from './mock';
import { TestProviders } from '../common/mock';

jest.mock('./api');
jest.mock('../common/lib/kibana/hooks');

describe('useFindCaseObservables', () => {
  const addError = jest.fn();
  (useToasts as jest.Mock).mockReturnValue({ addSuccess: jest.fn(), addError });
  (useCasesConfig as jest.Mock).mockReturnValue({ observablesTypeWritesEnabled: false });

  const params = { perPage: 50, sortField: 'createdAt' as const, sortOrder: 'desc' as const };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requests the page of the case', async () => {
    const spyOnFindObservables = jest.spyOn(api, 'findObservables');

    renderHook(() => useFindCaseObservables({ caseId: mockCase.id, params, enabled: true }), {
      wrapper: TestProviders,
    });

    await waitFor(() => {
      expect(spyOnFindObservables).toHaveBeenCalledWith(
        mockCase.id,
        params,
        expect.any(AbortSignal)
      );
    });
  });

  it('does not request a page when disabled', async () => {
    const spyOnFindObservables = jest.spyOn(api, 'findObservables');

    renderHook(() => useFindCaseObservables({ caseId: mockCase.id, params, enabled: false }), {
      wrapper: TestProviders,
    });

    await waitFor(() => {
      expect(spyOnFindObservables).not.toHaveBeenCalled();
    });
  });

  it('refetches when the case view refreshes, as adding, editing or deleting an observable does', async () => {
    const spyOnFindObservables = jest.spyOn(api, 'findObservables');

    const { result } = renderHook(
      () => {
        useFindCaseObservables({ caseId: mockCase.id, params, enabled: true });
        return useRefreshCaseViewPage();
      },
      { wrapper: TestProviders }
    );

    await waitFor(() => {
      expect(spyOnFindObservables).toHaveBeenCalledTimes(1);
    });

    act(() => {
      result.current();
    });

    await waitFor(() => {
      expect(spyOnFindObservables).toHaveBeenCalledTimes(2);
    });
  });

  it('shows an error toast when the request fails', async () => {
    jest.spyOn(api, 'findObservables').mockRejectedValueOnce(new Error('Something went wrong'));

    renderHook(() => useFindCaseObservables({ caseId: mockCase.id, params, enabled: true }), {
      wrapper: TestProviders,
    });

    await waitFor(() => {
      expect(addError).toHaveBeenCalled();
    });
  });
});
