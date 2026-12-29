/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import {
  SESSION_VISITS_MAX_PER_REQUEST,
  type SessionVisitDetail,
} from '../../../../common/sessions';
import { MAX_CACHED_VISITS, useVisitDetails } from './use_visit_details';

const mockFetch = jest.fn();
jest.mock('../../../hooks/use_api_client', () => ({
  useApiClient: () => ({ fetch: mockFetch }),
}));

const detail = (startTime: string): SessionVisitDetail => ({
  startTime,
  events: [],
  eventsTruncated: false,
  requests: [],
  requestsTruncated: false,
});

const startTimesOf = (call: number): string[] =>
  mockFetch.mock.calls[call][1].params.body.startTimes;

/** Lets the batching delay pass, and the request it sends resolve. */
const flush = () => act(async () => jest.advanceTimersByTimeAsync(100));

describe('useVisitDetails', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockFetch.mockReset();
    mockFetch.mockImplementation(async (_endpoint: string, { params }) => ({
      visits: params.body.startTimes.map(detail),
    }));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const render = () => renderHook(() => useVisitDetails({ serviceName: 'shop', sessionId: 'abc' }));

  it('loads the visits asked for together in one request, and keeps what loaded', async () => {
    const { result } = render();

    act(() => {
      result.current.request('a');
      result.current.request('b');
    });
    expect(mockFetch).not.toHaveBeenCalled();
    await flush();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      'POST /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/visits',
      expect.objectContaining({
        params: {
          path: { serviceName: 'shop', sessionId: 'abc' },
          body: { startTimes: ['a', 'b'] },
        },
      })
    );
    expect(result.current.states.get('a')).toEqual({ status: 'loaded', detail: detail('a') });
    expect(result.current.states.get('b')).toEqual({ status: 'loaded', detail: detail('b') });
  });

  it('asks for a visit once, however often it is asked for', async () => {
    const { result } = render();

    act(() => result.current.request('a'));
    await flush();
    act(() => result.current.request('a'));
    await flush();

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('splits what is asked for into requests of the most one can hold', async () => {
    const { result } = render();
    const total = SESSION_VISITS_MAX_PER_REQUEST + 5;

    act(() => {
      for (let index = 0; index < total; index++) {
        result.current.request(`v${index}`);
      }
    });
    await flush();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(startTimesOf(0)).toHaveLength(SESSION_VISITS_MAX_PER_REQUEST);
    expect(startTimesOf(1)).toHaveLength(5);
  });

  it('marks a visit the response lacks as failed', async () => {
    mockFetch.mockResolvedValue({ visits: [detail('a')] });
    const { result } = render();

    act(() => {
      result.current.request('a');
      result.current.request('gone');
    });
    await flush();

    expect(result.current.states.get('a')?.status).toBe('loaded');
    expect(result.current.states.get('gone')).toEqual({ status: 'error' });
  });

  it('asks again for a visit the response lacked when it is retried', async () => {
    mockFetch.mockResolvedValueOnce({ visits: [] });
    const { result } = render();

    act(() => result.current.request('a'));
    await flush();
    expect(result.current.states.get('a')).toEqual({ status: 'error' });

    act(() => result.current.retry('a'));
    await flush();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.current.states.get('a')?.status).toBe('loaded');
  });

  it('lets go of the visits loaded longest ago past what it keeps, and loads them again if asked', async () => {
    const { result } = render();
    const total = MAX_CACHED_VISITS + 10;

    for (let index = 0; index < total; index += SESSION_VISITS_MAX_PER_REQUEST) {
      act(() => {
        for (let at = index; at < Math.min(total, index + SESSION_VISITS_MAX_PER_REQUEST); at++) {
          result.current.request(`v${at}`);
        }
      });
      await flush();
    }

    expect(result.current.states.size).toBe(MAX_CACHED_VISITS);
    expect(result.current.states.has('v0')).toBe(false);
    expect(result.current.states.has(`v${total - 1}`)).toBe(true);

    const callsBefore = mockFetch.mock.calls.length;
    act(() => result.current.request('v0'));
    await flush();

    expect(mockFetch).toHaveBeenCalledTimes(callsBefore + 1);
    expect(result.current.states.get('v0')?.status).toBe('loaded');
  });

  it('marks the visits of a failed request, and loads them again on retry', async () => {
    mockFetch.mockRejectedValueOnce(new Error('boom'));
    const { result } = render();

    act(() => result.current.request('a'));
    await flush();
    expect(result.current.states.get('a')).toEqual({ status: 'error' });

    act(() => result.current.retry('a'));
    // The failed state is cleared at once, while it loads.
    expect(result.current.states.has('a')).toBe(false);
    await flush();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.current.states.get('a')?.status).toBe('loaded');
  });

  it('asks for no visit it was not asked for after it unmounts', async () => {
    const { result, unmount } = render();

    act(() => result.current.request('a'));
    unmount();
    await flush();

    expect(mockFetch).not.toHaveBeenCalled();
  });
});
