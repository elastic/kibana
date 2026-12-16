/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';

import { useIsTimelineAvailable } from './use_is_timeline_available';
import { INTERNAL_TIMELINES_BY_IDS_URL } from '../../../../common/constants';

const mockPost = jest.fn();
jest.mock('../../../common/lib/kibana', () => ({
  KibanaServices: {
    get: () => ({ http: { post: mockPost } }),
  },
}));

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
    logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
  });
  const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

describe('useIsTimelineAvailable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns true when the timeline is found', async () => {
    mockPost.mockResolvedValue({ timeline: [{ savedObjectId: 'timeline-1' }], totalCount: 1 });

    const { result } = renderHook(
      () => useIsTimelineAvailable({ timelineId: 'timeline-1', enabled: true }),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
    expect(mockPost).toHaveBeenCalledWith(
      INTERNAL_TIMELINES_BY_IDS_URL,
      expect.objectContaining({ body: JSON.stringify({ ids: ['timeline-1'] }), version: '1' })
    );
    expect(result.current).toBe(true);
  });

  it('returns false when the timeline was deleted', async () => {
    mockPost.mockResolvedValue({ timeline: [], totalCount: 0 });

    const { result } = renderHook(
      () => useIsTimelineAvailable({ timelineId: 'timeline-1', enabled: true }),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current).toBe(false));
  });

  it('keeps the link when the lookup fails', async () => {
    mockPost.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(
      () => useIsTimelineAvailable({ timelineId: 'timeline-1', enabled: true }),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(true);
  });

  it('does not call the API when disabled', () => {
    const { result } = renderHook(
      () => useIsTimelineAvailable({ timelineId: 'timeline-1', enabled: false }),
      { wrapper: createWrapper() }
    );

    expect(mockPost).not.toHaveBeenCalled();
    expect(result.current).toBe(true);
  });
});
