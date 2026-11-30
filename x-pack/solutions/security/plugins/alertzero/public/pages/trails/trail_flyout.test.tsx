/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './graph/__fixtures__/react_flow_test_setup';
import React from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { TrailResolution, TrailUnavailableReason } from '@kbn/alertzero-common';
import { useTrailByAlert, useTrailByBatch } from '../../hooks/use_trails_api';
import { TrailFlyout } from './trail_flyout';
import { renderWithProviders } from './graph/__fixtures__/render_with_providers';
import { forkedTrail } from './graph/__fixtures__/trail_fixtures';

jest.mock('../../hooks/use_trails_api');

const mockUseTrailByBatch = useTrailByBatch as jest.Mock;
const mockUseTrailByAlert = useTrailByAlert as jest.Mock;

const idle = { data: undefined, isLoading: false, error: null, refetch: jest.fn() };
const loaded = (data: TrailResolution) => ({ ...idle, data });

beforeEach(() => {
  jest.clearAllMocks();
  mockUseTrailByBatch.mockReturnValue(idle);
  mockUseTrailByAlert.mockReturnValue(idle);
});

const renderFlyout = (props: Partial<React.ComponentProps<typeof TrailFlyout>> = {}) => {
  const onClose = jest.fn();
  const utils = renderWithProviders(<TrailFlyout onClose={onClose} {...props} />);
  return { ...utils, onClose };
};

describe('trail_flyout', () => {
  it('loads the trail by batch id and renders the graph', async () => {
    mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
    renderFlyout({ batchExecutionId: 'batch-exec-1', alertId: 'a1' });

    expect(mockUseTrailByBatch).toHaveBeenCalledWith('batch-exec-1', 'a1');
    expect(mockUseTrailByAlert).toHaveBeenCalledWith(undefined);
    expect(await screen.findByTestId('trailGraph')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByTestId(/^trailNode-/).length).toBeGreaterThan(0));
    expect(screen.getByTestId('trailFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('trailFlyoutTitle')).toHaveTextContent('Trail for Suspicious Login');
    expect(screen.getByTestId('trailFlyoutReference')).toHaveTextContent('Triage run batch-exec-1');
  });

  it('loads the trail by alert id when only an alert is given', async () => {
    mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
    renderFlyout({ alertId: 'a1' });

    expect(mockUseTrailByAlert).toHaveBeenCalledWith('a1');
    expect(mockUseTrailByBatch).toHaveBeenCalledWith(undefined, 'a1');
    expect(await screen.findByTestId('trailGraph')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByTestId(/^trailNode-/).length).toBeGreaterThan(0));
    expect(screen.getByTestId('trailFlyoutReference')).toHaveTextContent('Alert a1');
  });

  it('uses a generic title when the trail has no rule name', async () => {
    const trail = forkedTrail();
    mockUseTrailByBatch.mockReturnValue(
      loaded({
        kind: 'trail',
        trail: {
          ...trail,
          nodes: trail.nodes.map((node) =>
            node.type === 'alerts'
              ? { ...node, details: { ...node.details, ruleName: undefined } }
              : node
          ),
        },
      })
    );
    renderFlyout({ batchExecutionId: 'batch-exec-1' });

    await waitFor(() => expect(screen.getAllByTestId(/^trailNode-/).length).toBeGreaterThan(0));
    expect(screen.getByTestId('trailFlyoutTitle')).toHaveTextContent('Alert triage trail');
  });

  it.each<[TrailUnavailableReason, string]>([
    ['not_found', 'No triage run found'],
    ['not_triaged', 'This alert has not been triaged'],
    ['pending', 'Triage is still pending'],
    ['failed', 'Triage failed for this alert'],
    ['forbidden', 'You cannot view this trail'],
  ])('shows an empty prompt with the reason for %s', (reason, title) => {
    mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'unavailable', reason }));
    renderFlyout({ alertId: 'a1' });

    const prompt = screen.getByTestId('trailFlyoutUnavailable');
    expect(prompt).toHaveTextContent(title);
    expect(prompt).toHaveAttribute('data-reason', reason);
    expect(screen.queryByTestId('trailGraph')).not.toBeInTheDocument();
  });

  describe('a trail opened by its triage run', () => {
    it.each<[TrailUnavailableReason, string, string]>([
      ['not_found', 'This triage run was not found', 'The triage run could not be found.'],
      [
        'forbidden',
        'You cannot view this triage run',
        'Your role does not give access to this triage run',
      ],
    ])('speaks of the run for %s', (reason, title, body) => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'unavailable', reason }));
      renderFlyout({ batchExecutionId: 'batch-exec-1' });

      const prompt = screen.getByTestId('trailFlyoutUnavailable');
      expect(prompt).toHaveTextContent(title);
      expect(prompt).toHaveTextContent(body);
      expect(prompt).not.toHaveTextContent('this alert');
      expect(prompt).toHaveAttribute('data-reason', reason);
    });

    it('speaks of the run even when an alert is highlighted along with it', () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'unavailable', reason: 'not_found' }));
      renderFlyout({ batchExecutionId: 'batch-exec-1', alertId: 'a1' });

      expect(screen.getByTestId('trailFlyoutUnavailable')).toHaveTextContent(
        'This triage run was not found'
      );
    });

    it('falls back to the alert copy for a reason only an alert can have', () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'unavailable', reason: 'not_triaged' }));
      renderFlyout({ batchExecutionId: 'batch-exec-1' });

      expect(screen.getByTestId('trailFlyoutUnavailable')).toHaveTextContent(
        'This alert has not been triaged'
      );
    });
  });

  it('keeps the alert wording for not_found and forbidden on the alert path', () => {
    mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'unavailable', reason: 'not_found' }));
    renderFlyout({ alertId: 'a1' });

    expect(screen.getByTestId('trailFlyoutUnavailable')).toHaveTextContent(
      'No triage run that handled this alert could be found.'
    );
  });

  it('shows a generic prompt for a reason it does not know', () => {
    mockUseTrailByAlert.mockReturnValue(
      loaded({ kind: 'unavailable', reason: 'brand_new' as TrailUnavailableReason })
    );
    renderFlyout({ alertId: 'a1' });

    expect(screen.getByTestId('trailFlyoutUnavailable')).toHaveTextContent('No trail available');
  });

  it('shows a loading state and an error state', () => {
    mockUseTrailByBatch.mockReturnValue({ ...idle, isLoading: true });
    const { unmount } = renderFlyout({ batchExecutionId: 'batch-exec-1' });
    expect(screen.getByTestId('trailFlyoutLoading')).toBeInTheDocument();
    unmount();

    const refetch = jest.fn();
    mockUseTrailByBatch.mockReturnValue({ ...idle, error: new Error('boom'), refetch });
    renderFlyout({ batchExecutionId: 'batch-exec-1' });

    expect(screen.getByTestId('trailFlyoutError')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('trailFlyoutRetry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('calls onClose from the close button', () => {
    mockUseTrailByBatch.mockReturnValue({ ...idle, isLoading: true });
    const { onClose } = renderFlyout({ batchExecutionId: 'batch-exec-1' });

    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalled();
  });
});
