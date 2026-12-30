/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { SessionsStatus } from '../../../../common/sessions';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { useMobileSummariesReady } from './use_mobile_summaries_ready';

jest.mock('../../../application/sessions_status_provider');

const mockMobile = (mobile: Partial<SessionsStatus> | undefined) =>
  jest.mocked(useSessionsStatus).mockReturnValue({
    status: mobile && { mobile: { installed: true, rebuilding: false, ...mobile } },
  } as ReturnType<typeof useSessionsStatus>);

describe('useMobileSummariesReady', () => {
  it('returns the mobile status, with the key unchanged while the summaries stay ready', () => {
    mockMobile({});
    const { result, rerender } = renderHook(() => useMobileSummariesReady());
    rerender();

    expect(result.current.status).toEqual({ installed: true, rebuilding: false });
    expect(result.current.readyKey).toBe(0);
  });

  it.each([
    ['not set up', { installed: false }],
    ['rebuilding', { rebuilding: true }],
  ])('changes the key once the summaries become ready after being %s', (_state, notReady) => {
    mockMobile(notReady);
    const { result, rerender } = renderHook(() => useMobileSummariesReady());
    expect(result.current.readyKey).toBe(0);

    mockMobile({});
    rerender();
    expect(result.current.readyKey).toBe(1);

    rerender();
    expect(result.current.readyKey).toBe(1);
  });

  it('keeps the key while the status is unknown, and when it first loads ready', () => {
    mockMobile(undefined);
    const { result, rerender } = renderHook(() => useMobileSummariesReady());
    expect(result.current.status).toBeUndefined();

    mockMobile({});
    rerender();
    expect(result.current.readyKey).toBe(0);
  });
});
