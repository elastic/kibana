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

const sourceAdded: UnitChange = { kind: 'source', op: 'added', id: 'src', name: 'private name' };
const processingEdited: UnitChange = { kind: 'other' };
const changes = [sourceAdded, processingEdited];

interface Props {
  isReviewOpen: boolean;
  changes: UnitChange[];
}

const renderTracking = (initialProps: Partial<Props> = {}, wrapper?: React.ComponentType) =>
  renderHook((props: Props) => useTrackSaveAttempted(props), {
    initialProps: { isReviewOpen: true, changes, ...initialProps },
    wrapper,
  });

describe('useTrackSaveAttempted', () => {
  beforeEach(() => {
    mockTelemetryClient.trackConfigSaveAttempted.mockReset();
    mockTelemetryClient.trackConfigSaveFailed.mockReset();
  });

  it('reports one attempt when the review opens, with the types of the changes it shows', () => {
    renderTracking();

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledWith({
      surface: 'canvas',
      changed_node_types: ['other', 'source'],
    });
  });

  it('reports one attempt for a review that is opened and then cancelled', () => {
    const { rerender } = renderTracking();
    rerender({ isReviewOpen: false, changes });

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(1);
  });

  it('reports nothing more for the first accepted Save click of an open review', () => {
    const { result } = renderTracking();

    result.current();

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(1);
  });

  it('reports one more attempt for each retry after the first Save click', () => {
    const { result } = renderTracking();

    result.current();
    result.current();
    result.current();

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(3);
  });

  it('keeps the count when the changes land and the review closes after the save', () => {
    const { result, rerender } = renderTracking();
    result.current();
    rerender({ isReviewOpen: true, changes: [] });
    rerender({ isReviewOpen: false, changes: [] });

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(1);
  });

  it('reports again for the next review, and its first Save click is free again', () => {
    const { result, rerender } = renderTracking();
    result.current();
    rerender({ isReviewOpen: false, changes });
    rerender({ isReviewOpen: true, changes });
    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(2);

    result.current();

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(2);
  });

  it('reports one attempt per open under StrictMode', () => {
    renderTracking({}, React.StrictMode);

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(1);
  });

  it('reports nothing while the review is closed, or when it opens without changes', () => {
    renderTracking({ isReviewOpen: false });
    renderTracking({ changes: [] });

    expect(mockTelemetryClient.trackConfigSaveAttempted).not.toHaveBeenCalled();
  });

  it('does not throw when the telemetry client does', () => {
    mockTelemetryClient.trackConfigSaveAttempted.mockImplementation(() => {
      throw new Error('telemetry');
    });

    expect(() => renderTracking().result.current()).not.toThrow();
  });

  it('reports the attempt before the validate failure of a blocked review', () => {
    const problem: UnitProblem = { code: 'duplicate_source_ids', message: 'private message' };
    renderHook(() => {
      useTrackSaveAttempted({ isReviewOpen: true, changes });
      useTrackBlockedReview({ isReviewOpen: true, problems: [problem], check: { status: 'idle' } });
    }, {});

    expect(mockTelemetryClient.trackConfigSaveAttempted).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackConfigSaveFailed).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'validate' })
    );
    expect(mockTelemetryClient.trackConfigSaveAttempted.mock.invocationCallOrder[0]).toBeLessThan(
      mockTelemetryClient.trackConfigSaveFailed.mock.invocationCallOrder[0]
    );
  });
});
