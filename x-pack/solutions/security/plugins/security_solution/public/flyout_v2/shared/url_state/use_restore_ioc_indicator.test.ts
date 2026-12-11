/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { useKibana } from '../../../common/lib/kibana';
import { createFetchIndicatorById } from '../../../cases/attachments/indicator/services/fetch_indicator_by_id';
import { useRestoreIocIndicator } from './use_restore_ioc_indicator';

jest.mock('../../../common/lib/kibana');
jest.mock('../../../cases/attachments/indicator/services/fetch_indicator_by_id');

const searchService = {};
const fetchIndicatorById = jest.fn();

const indicator = {
  _id: 'ioc-1',
  _index: 'logs-ti_abusech.malware',
  fields: { 'threat.indicator.name': ['example.com'] },
};

describe('useRestoreIocIndicator', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useKibana as jest.Mock).mockReturnValue({ services: { data: { search: searchService } } });
    (createFetchIndicatorById as jest.Mock).mockReturnValue(fetchIndicatorById);
  });

  it('fetches the indicator through the threat intelligence search, scoped to its index', async () => {
    fetchIndicatorById.mockResolvedValue(indicator);

    const { result } = renderHook(() =>
      useRestoreIocIndicator({
        indicatorId: 'ioc-1',
        indicatorIndex: 'logs-ti_abusech.malware',
        skip: false,
      })
    );

    expect(result.current).toEqual({ isSettled: false, indicator: undefined });
    await waitFor(() => expect(result.current).toEqual({ isSettled: true, indicator }));
    expect(createFetchIndicatorById).toHaveBeenCalledWith({ searchService });
    expect(fetchIndicatorById).toHaveBeenCalledWith(
      { indicatorId: 'ioc-1', indicatorIndex: 'logs-ti_abusech.malware' },
      expect.any(AbortSignal)
    );
  });

  it('settles without an indicator when it is not found', async () => {
    fetchIndicatorById.mockResolvedValue(undefined);

    const { result } = renderHook(() =>
      useRestoreIocIndicator({ indicatorId: 'ioc-1', indicatorIndex: 'ti-*', skip: false })
    );

    await waitFor(() => expect(result.current).toEqual({ isSettled: true, indicator: undefined }));
  });

  it('settles without an indicator when the fetch fails', async () => {
    fetchIndicatorById.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() =>
      useRestoreIocIndicator({ indicatorId: 'ioc-1', indicatorIndex: 'ti-*', skip: false })
    );

    await waitFor(() => expect(result.current).toEqual({ isSettled: true, indicator: undefined }));
  });

  it('does not fetch and is settled when skipped', () => {
    const { result } = renderHook(() =>
      useRestoreIocIndicator({ indicatorId: '', indicatorIndex: '', skip: true })
    );

    expect(result.current).toEqual({ isSettled: true, indicator: undefined });
    expect(fetchIndicatorById).not.toHaveBeenCalled();
  });
});
