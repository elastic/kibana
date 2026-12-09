/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderQuery } from '../../../../management/hooks/test_utils';
import { useGetGapAutoFillScheduler } from './use_gap_auto_fill_scheduler';
import { getGapAutoFillScheduler } from '../api';

jest.mock('../api', () => ({ getGapAutoFillScheduler: jest.fn() }));
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'default' }));

const mockGetGapAutoFillScheduler = getGapAutoFillScheduler as jest.Mock;

const fetchError = (status: number) =>
  Object.assign(new Error(`status ${status}`), {
    name: 'HttpFetchError',
    request: {},
    response: { status },
  });

describe('useGetGapAutoFillScheduler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('resolves to null when no scheduler exists, so a 404 is data rather than an error', async () => {
    mockGetGapAutoFillScheduler.mockRejectedValue(fetchError(404));

    const result = await renderQuery(() => useGetGapAutoFillScheduler(), 'isSuccess');

    expect(result.data).toBeNull();
    expect(result.error).toBeNull();
  });

  it('keeps every other failure as an error', async () => {
    // react-query logs a failed query
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetGapAutoFillScheduler.mockRejectedValue(fetchError(500));

    const result = await renderQuery(() => useGetGapAutoFillScheduler(), 'isError');

    expect(result.error).toEqual(expect.objectContaining({ response: { status: 500 } }));
  });
});
