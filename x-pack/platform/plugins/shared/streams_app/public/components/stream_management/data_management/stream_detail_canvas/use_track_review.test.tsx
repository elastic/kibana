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
import { useTrackReview } from './use_track_review';
import type { UnitReviewCheck } from './use_unit_review_check';

const mockTelemetryClient = {
  trackConfigReviewOpened: jest.fn(),
  trackConfigSaveFailed: jest.fn(),
};

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

const changes: UnitChange[] = [{ kind: 'source', op: 'added', id: 'src', name: 'private name' }];
const invalidCheck = (overrides: Partial<Extract<UnitReviewCheck, { status: 'invalid' }>> = {}) =>
  ({
    status: 'invalid',
    errors: ['private message'],
    warnings: [],
    codes: [],
    errorCount: 1,
    ...overrides,
  }) satisfies UnitReviewCheck;

type Props = Parameters<typeof useTrackReview>[0];

const renderReview = (initialProps: Partial<Props> = {}, options = {}) =>
  renderHook((props: Props) => useTrackReview(props), {
    initialProps: {
      isReviewOpen: true,
      changes,
      problems: [],
      check: { status: 'idle' } as UnitReviewCheck,
      ...initialProps,
    },
    ...options,
  });

describe('useTrackReview', () => {
  const { trackConfigReviewOpened: opened, trackConfigSaveFailed: failed } = mockTelemetryClient;

  beforeEach(() => {
    opened.mockReset();
    failed.mockReset();
  });

  it('reports each opening once, including under StrictMode', () => {
    const idle: UnitReviewCheck = { status: 'idle' };
    const { rerender } = renderReview({}, { wrapper: React.StrictMode });
    rerender({ isReviewOpen: true, changes: [...changes], problems: [], check: idle });
    expect(opened.mock.calls).toEqual([[{ surface: 'canvas', changed_node_types: ['source'] }]]);

    rerender({ isReviewOpen: false, changes, problems: [], check: idle });
    rerender({ isReviewOpen: true, changes, problems: [], check: idle });
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it('reports the opening before the validate failure of a blocked review', () => {
    const problem: UnitProblem = { code: 'duplicate_source_ids', message: 'private message' };
    renderReview({ problems: [problem] });

    expect(opened).toHaveBeenCalledTimes(1);
    expect(failed.mock.calls).toEqual([
      [
        {
          stage: 'validate',
          surface: 'canvas',
          error_codes: ['duplicate_source_ids'],
          error_count: 1,
        },
      ],
    ]);
    expect(opened.mock.invocationCallOrder[0]).toBeLessThan(failed.mock.invocationCallOrder[0]);
  });

  it('reports a failed check once, counting errors before deduplicating their messages', () => {
    const { rerender } = renderReview({ check: { status: 'running' } });
    expect(failed).not.toHaveBeenCalled();

    const check = invalidCheck({ codes: ['E034_SCHEMA_VIOLATION', 'private code'], errorCount: 2 });
    rerender({ isReviewOpen: true, changes, problems: [], check });
    rerender({ isReviewOpen: true, changes, problems: [], check: { ...check } });

    expect(opened).toHaveBeenCalledTimes(1);
    expect(failed.mock.calls).toEqual([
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
  ])('classifies a failed check without codes as $code', ({ check, code }) => {
    renderReview({ check });
    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({ error_codes: [code], error_count: 1 })
    );
  });
});
