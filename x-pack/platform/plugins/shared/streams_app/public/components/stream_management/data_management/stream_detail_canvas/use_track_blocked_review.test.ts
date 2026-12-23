/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { UnitProblem } from '../../../../services/unit_problems';
import { useTrackBlockedReview } from './use_track_blocked_review';
import type { UnitReviewCheck } from './use_unit_review_check';

const mockTelemetryClient = { trackConfigSaveFailed: jest.fn() };

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

const duplicateSources: UnitProblem = {
  code: 'duplicate_source_ids',
  message: 'Source IDs must be unique.',
};

const invalidCheck = (overrides: Partial<Extract<UnitReviewCheck, { status: 'invalid' }>> = {}) =>
  ({
    status: 'invalid',
    errors: ['private message'],
    warnings: [],
    codes: [],
    errorCount: 1,
    ...overrides,
  }) satisfies UnitReviewCheck;

interface Props {
  isReviewOpen: boolean;
  problems: UnitProblem[];
  check: UnitReviewCheck;
}

const renderTracking = (initialProps: Partial<Props> = {}) =>
  renderHook((props: Props) => useTrackBlockedReview(props), {
    initialProps: { isReviewOpen: true, problems: [], check: { status: 'idle' }, ...initialProps },
  });

describe('useTrackBlockedReview', () => {
  beforeEach(() => {
    mockTelemetryClient.trackConfigSaveFailed.mockReset();
  });

  it('reports save-failed with stage validate and the client codes when the review opens with problems', () => {
    renderTracking({ problems: [duplicateSources] });

    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledWith({
      stage: 'validate',
      error_codes: ['duplicate_source_ids'],
      error_count: 1,
      surface: 'canvas',
    });
  });

  it('reports the allowlisted server codes when the check settles as invalid', () => {
    const { rerender } = renderTracking({ check: { status: 'running' } });
    expect(mockTelemetryClient.trackConfigSaveFailed).not.toHaveBeenCalled();

    rerender({
      isReviewOpen: true,
      problems: [],
      check: invalidCheck({
        errors: ['one', 'two'],
        codes: ['E034_SCHEMA_VIOLATION', 'my own code'],
        errorCount: 2,
      }),
    });

    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledWith({
      stage: 'validate',
      error_codes: ['E034_SCHEMA_VIOLATION', 'other'],
      error_count: 2,
      surface: 'canvas',
    });
  });

  it('counts every error diagnostic, also when they share a message', () => {
    renderTracking({
      check: invalidCheck({
        errors: ['same message'],
        codes: ['E034_SCHEMA_VIOLATION', 'E101_OTTL_PARSE'],
        errorCount: 2,
      }),
    });

    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledWith(
      expect.objectContaining({ error_count: 2 })
    );
  });

  it('reports error code request_failed when the check request was refused', () => {
    renderTracking({ check: invalidCheck({ requestFailed: true }) });

    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledWith({
      stage: 'validate',
      error_codes: ['request_failed'],
      error_count: 1,
      surface: 'canvas',
    });
  });

  it('reports error code other for an invalid verdict without error diagnostics', () => {
    renderTracking({ check: invalidCheck({ codes: [], errorCount: 0 }) });

    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledWith({
      stage: 'validate',
      error_codes: ['other'],
      error_count: 1,
      surface: 'canvas',
    });
  });

  it('reports once per open, and again when the review is closed and opened again', () => {
    const blocked: Props = {
      isReviewOpen: true,
      problems: [duplicateSources],
      check: { status: 'idle' },
    };
    const { rerender } = renderTracking(blocked);
    rerender({ ...blocked, problems: [{ ...duplicateSources }] });
    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledTimes(1);

    rerender({ ...blocked, isReviewOpen: false });
    rerender(blocked);

    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledTimes(2);
  });

  it.each<[string, UnitReviewCheck]>([
    ['is idle', { status: 'idle' }],
    ['runs', { status: 'running' }],
    ['is valid', { status: 'valid', warnings: ['a warning'] }],
    ['is unavailable', { status: 'unavailable' }],
  ])('reports nothing while the check %s', (_name, check) => {
    renderTracking({ check });

    expect(mockTelemetryClient.trackConfigSaveFailed).not.toHaveBeenCalled();
  });

  it('reports nothing while the review is closed', () => {
    renderTracking({ isReviewOpen: false, problems: [duplicateSources], check: invalidCheck() });

    expect(mockTelemetryClient.trackConfigSaveFailed).not.toHaveBeenCalled();
  });

  it('does not throw when the telemetry client does', () => {
    mockTelemetryClient.trackConfigSaveFailed.mockImplementation(() => {
      throw new Error('telemetry');
    });

    expect(() => renderTracking({ problems: [duplicateSources] })).not.toThrow();
  });
});
