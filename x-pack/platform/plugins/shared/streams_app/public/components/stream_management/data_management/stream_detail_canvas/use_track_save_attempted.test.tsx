/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook } from '@testing-library/react';
import type { UnitChange } from '../../../../services/unit_changes';
import type { UnitProblem } from '../../../../services/unit_problems';
import { useTrackBlockedReview } from './use_track_blocked_review';
import { useTrackSaveAttempted } from './use_track_save_attempted';

const mockTelemetryClient = {
  trackConfigSaveAttempted: jest.fn(),
  trackConfigSaveFailed: jest.fn(),
};

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

const changes: UnitChange[] = [{ kind: 'source', op: 'added', id: 'src', name: 'private name' }];

describe('useTrackSaveAttempted', () => {
  beforeEach(() => {
    mockTelemetryClient.trackConfigSaveAttempted.mockReset();
    mockTelemetryClient.trackConfigSaveFailed.mockReset();
  });

  it('counts each review and retry once, including under StrictMode', () => {
    const { result, rerender } = renderHook(
      (isReviewOpen: boolean) => useTrackSaveAttempted({ isReviewOpen, changes }),
      { initialProps: true, wrapper: React.StrictMode }
    );
    const attempt = mockTelemetryClient.trackConfigSaveAttempted;
    expect(attempt).toHaveBeenCalledWith({ surface: 'canvas', changed_node_types: ['source'] });
    result.current();
    expect(attempt).toHaveBeenCalledTimes(1);

    result.current();
    expect(attempt).toHaveBeenCalledTimes(2);

    rerender(false);
    rerender(true);
    result.current();
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it('reports the attempt before the validate failure of a blocked review', () => {
    const problem: UnitProblem = { code: 'duplicate_source_ids', message: 'private message' };
    renderHook(() => {
      useTrackSaveAttempted({ isReviewOpen: true, changes });
      useTrackBlockedReview({ isReviewOpen: true, problems: [problem], check: { status: 'idle' } });
    }, {});

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledWith({
      stage: 'validate',
      surface: 'canvas',
      error_codes: ['duplicate_source_ids'],
      error_count: 1,
    });
    expect(mockTelemetryClient.trackConfigSaveAttempted.mock.invocationCallOrder[0]).toBeLessThan(
      mockTelemetryClient.trackConfigSaveFailed.mock.invocationCallOrder[0]
    );
  });
});
