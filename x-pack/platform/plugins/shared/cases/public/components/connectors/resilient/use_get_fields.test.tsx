/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';

import { useKibana, useToasts } from '../../../common/lib/kibana';
import { TestProviders } from '../../../common/mock';
import { connector } from '../mock';
import { getFields } from './api';
import { resilientFields } from './mocks';
import { useGetFields } from './use_get_fields';

jest.mock('../../../common/lib/kibana');
jest.mock('./api');

const useKibanaMock = useKibana as jest.Mocked<typeof useKibana>;
const getFieldsMock = jest.mocked(getFields);

describe('useGetFields', () => {
  const { http } = useKibanaMock().services;
  const addError = jest.fn();
  const errorResponse = {
    status: 'error' as const,
    message: 'an error occurred while running the action',
    serviceMessage: 'Unable to get fields',
    actionId: connector.id,
  };

  const renderUseGetFields = () =>
    renderHook(() => useGetFields({ http, connector }), { wrapper: TestProviders });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useToasts).mockReturnValue({
      addSuccess: jest.fn(),
      addError,
    } as unknown as ReturnType<typeof useToasts>);
  });

  it('keeps the last loaded fields when a refetch returns a connector error', async () => {
    getFieldsMock.mockResolvedValueOnce({
      status: 'ok',
      data: resilientFields,
      actionId: connector.id,
    });
    const { result } = renderUseGetFields();
    await waitFor(() => expect(result.current.data?.status).toBe('ok'));
    const loadedFields = result.current.data?.data;
    expect(loadedFields?.fields).toHaveLength(resilientFields.length);

    getFieldsMock.mockResolvedValueOnce(errorResponse);
    await act(async () => {
      await result.current.refetch();
    });

    await waitFor(() => expect(result.current.data?.status).toBe('error'));
    expect(result.current.data?.data).toEqual(loadedFields);
    expect(addError).toHaveBeenCalledTimes(1);
  });

  it('returns no fields when the first load returns a connector error', async () => {
    getFieldsMock.mockResolvedValueOnce(errorResponse);
    const { result } = renderUseGetFields();

    await waitFor(() => expect(result.current.data?.status).toBe('error'));
    expect(result.current.data?.data).toEqual({ fields: [], fieldsObj: {} });
    expect(addError).toHaveBeenCalledTimes(1);
  });
});
