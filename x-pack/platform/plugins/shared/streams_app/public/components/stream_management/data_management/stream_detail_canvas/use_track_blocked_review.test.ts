/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useTrackBlockedReview } from './use_track_blocked_review';
import type { UnitReviewCheck } from './use_unit_review_check';

const mockTelemetryClient = { trackConfigSaveFailed: jest.fn() };

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

const invalidCheck = (overrides: Partial<Extract<UnitReviewCheck, { status: 'invalid' }>> = {}) =>
  ({
    status: 'invalid',
    errors: ['private message'],
    warnings: [],
    codes: [],
    errorCount: 1,
    ...overrides,
  }) satisfies UnitReviewCheck;

describe('useTrackBlockedReview', () => {
  beforeEach(() => {
    mockTelemetryClient.trackConfigSaveFailed.mockReset();
  });

  const useTracking = (check: UnitReviewCheck) =>
    useTrackBlockedReview({ isReviewOpen: true, problems: [], check });

  it('reports a blocked review once, counting errors before deduplicating their messages', () => {
    const { rerender } = renderHook(useTracking, {
      initialProps: { status: 'running' } as UnitReviewCheck,
    });
    expect(mockTelemetryClient.trackConfigSaveFailed).not.toHaveBeenCalled();

    const check = invalidCheck({ codes: ['E034_SCHEMA_VIOLATION', 'private code'], errorCount: 2 });
    rerender(check);
    rerender({ ...check });
    expect(mockTelemetryClient.trackConfigSaveFailed.mock.calls).toEqual([
      [
        {
          stage: 'validate',
          surface: 'canvas',
          error_codes: ['E034_SCHEMA_VIOLATION', 'other'],
          error_count: 2,
        },
      ],
    ]);
  });

  it.each([
    { check: invalidCheck({ requestFailed: true }), code: 'request_failed' },
    { check: invalidCheck({ errorCount: 0 }), code: 'other' },
  ])('classifies a blocked review without codes as $code', ({ check, code }) => {
    renderHook(useTracking, { initialProps: check });
    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledWith(
      expect.objectContaining({ error_codes: [code], error_count: 1 })
    );
  });
});
