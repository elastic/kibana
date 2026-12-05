/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './graph/__fixtures__/react_flow_test_setup';
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { TrailResolution, TrailUnavailableReason } from '@kbn/alertzero-common';
import { useTrailByAlert, useTrailByBatch } from '../../hooks/use_trails_api';
import { TrailFlyout } from './trail_flyout';
import { renderWithProviders } from './graph/__fixtures__/render_with_providers';
import { evidenceNode, forkedTrail } from './graph/__fixtures__/trail_fixtures';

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
  const onViewChange = jest.fn();
  const onPinChange = jest.fn();
  const onOnlyPathChange = jest.fn();
  const utils = renderWithProviders(
    <TrailFlyout
      onClose={onClose}
      view="summary"
      onViewChange={onViewChange}
      onlyPath={false}
      onPinChange={onPinChange}
      onOnlyPathChange={onOnlyPathChange}
      {...props}
    />
  );
  return { ...utils, onClose, onViewChange, onPinChange, onOnlyPathChange };
};

describe('trail_flyout', () => {
  it('loads the trail by batch id and renders the graph', async () => {
    mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
    renderFlyout({ batchExecutionId: 'batch-exec-1', alertId: 'a1', view: 'graph' });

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
    renderFlyout({ alertId: 'a1', view: 'graph' });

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
    renderFlyout({ batchExecutionId: 'batch-exec-1', view: 'graph' });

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

  describe('tabs', () => {
    const tabs = ['summary', 'graph'] as const;

    it('opens on the summary and renders the summary of the one resolved trail', () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      renderFlyout({ batchExecutionId: 'batch-exec-1', alertId: 'a1' });

      expect(screen.getByTestId('trailFlyoutTab-summary')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('trailFlyoutTab-graph')).toHaveAttribute('aria-selected', 'false');
      expect(screen.getByTestId('trailFlyoutTab-summary')).toHaveTextContent('Summary');
      expect(screen.getByTestId('trailFlyoutTab-graph')).toHaveTextContent('Full trail');
      expect(screen.getByTestId('trailSummary')).toBeInTheDocument();
      expect(screen.queryByTestId('trailGraph')).not.toBeInTheDocument();
    });

    it('asks for the graph view when Full trail is clicked, and does not switch by itself', () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      const { onViewChange } = renderFlyout({ batchExecutionId: 'batch-exec-1' });

      fireEvent.click(screen.getByTestId('trailFlyoutTab-graph'));

      expect(onViewChange).toHaveBeenCalledTimes(1);
      expect(onViewChange).toHaveBeenCalledWith('graph');
      expect(screen.getByTestId('trailSummary')).toBeInTheDocument();
    });

    it('asks for the summary view when Summary is clicked on the graph view', async () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      const { onViewChange } = renderFlyout({ batchExecutionId: 'batch-exec-1', view: 'graph' });
      await waitFor(() => expect(screen.getAllByTestId(/^trailNode-/).length).toBeGreaterThan(0));

      fireEvent.click(screen.getByTestId('trailFlyoutTab-summary'));

      expect(onViewChange).toHaveBeenCalledWith('summary');
    });

    it('switches to the summary view from the Read in Summary link of the evidence panel', async () => {
      const trail = forkedTrail('a1');
      mockUseTrailByBatch.mockReturnValue(
        loaded({ kind: 'trail', trail: { ...trail, nodes: [...trail.nodes, evidenceNode()] } })
      );
      const { onViewChange } = renderFlyout({ batchExecutionId: 'batch-exec-1', view: 'graph' });
      fireEvent.click(await screen.findByTestId('trailNode-evidence'));

      fireEvent.click(await screen.findByRole('button', { name: 'Read in Summary' }));

      expect(onViewChange).toHaveBeenCalledTimes(1);
      expect(onViewChange).toHaveBeenCalledWith('summary');
    });

    it('shows the graph and selects Full trail for view graph', async () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      renderFlyout({ batchExecutionId: 'batch-exec-1', alertId: 'a1', view: 'graph' });

      expect(screen.getByTestId('trailFlyoutTab-graph')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('trailFlyoutTab-summary')).toHaveAttribute(
        'aria-selected',
        'false'
      );
      expect(await screen.findByTestId('trailGraph')).toBeInTheDocument();
      expect(screen.queryByTestId('trailSummary')).not.toBeInTheDocument();
    });

    it.each(tabs)(
      'labels the tab panel by the selected %s tab and ties both tabs to it',
      (view) => {
        renderFlyout({ batchExecutionId: 'batch-exec-1', view });

        const panel = screen.getByRole('tabpanel');
        const selectedTab = screen.getByTestId(`trailFlyoutTab-${view}`);
        expect(selectedTab.id).not.toBe('');
        expect(panel).toHaveAttribute('aria-labelledby', selectedTab.id);
        tabs.forEach((tab) => {
          expect(screen.getByTestId(`trailFlyoutTab-${tab}`)).toHaveAttribute(
            'aria-controls',
            panel.id
          );
        });
        expect(screen.getByRole('tabpanel', { name: selectedTab.textContent ?? '' })).toBe(panel);
      }
    );

    it.each(tabs)('shows the loading state on the %s view', (view) => {
      mockUseTrailByBatch.mockReturnValue({ ...idle, isLoading: true });
      renderFlyout({ batchExecutionId: 'batch-exec-1', view });

      expect(screen.getByTestId('trailFlyoutLoading')).toBeInTheDocument();
      expect(screen.queryByTestId('trailSummary')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailGraph')).not.toBeInTheDocument();
      expect(screen.getByTestId(`trailFlyoutTab-${view}`)).toHaveAttribute('aria-selected', 'true');
    });

    it.each(tabs)('shows the error state and retries on the %s view', (view) => {
      const refetch = jest.fn();
      mockUseTrailByBatch.mockReturnValue({ ...idle, error: new Error('boom'), refetch });
      renderFlyout({ batchExecutionId: 'batch-exec-1', view });

      expect(screen.getByTestId('trailFlyoutError')).toBeInTheDocument();
      expect(screen.queryByTestId('trailSummary')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailGraph')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('trailFlyoutRetry'));
      expect(refetch).toHaveBeenCalledTimes(1);
    });

    it.each(tabs)('shows the unavailable prompt on the %s view', (view) => {
      mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'unavailable', reason: 'not_triaged' }));
      renderFlyout({ alertId: 'a1', view });

      expect(screen.getByTestId('trailFlyoutUnavailable')).toHaveTextContent(
        'This alert has not been triaged'
      );
      expect(screen.queryByTestId('trailSummary')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailGraph')).not.toBeInTheDocument();
    });
  });

  it('calls onClose from the close button', () => {
    mockUseTrailByBatch.mockReturnValue({ ...idle, isLoading: true });
    const { onClose } = renderFlyout({ batchExecutionId: 'batch-exec-1' });

    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalled();
  });

  describe('the pinned alert', () => {
    it('gives the graph the pin: the chip names it and the switch reports its changes', async () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      const { onOnlyPathChange } = renderFlyout({
        batchExecutionId: 'batch-exec-1',
        view: 'graph',
        pinnedAlertId: 'a3',
      });

      const chip = await screen.findByTestId('trailPinChip');
      expect(within(chip).getByTestId('trailPinChipAlertId-a3')).toBeInTheDocument();
      fireEvent.click(within(chip).getByTestId('trailPinOnlySwitch'));
      expect(onOnlyPathChange).toHaveBeenCalledWith(true);
    });

    it('draws only the path of the pinned alert for onlyPath', async () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      renderFlyout({
        batchExecutionId: 'batch-exec-1',
        view: 'graph',
        pinnedAlertId: 'a4',
        onlyPath: true,
      });

      await waitFor(() =>
        expect(screen.getAllByTestId('trailNode-classification')).toHaveLength(1)
      );
      expect(screen.queryByTestId('trailAlertRow-a1')).not.toBeInTheDocument();
      expect(screen.getAllByTestId('trailAlertRow-a4').length).toBeGreaterThan(0);
    });

    it('pins an alert from a row of the graph, with the run the trail resolved to', async () => {
      mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      const { onPinChange } = renderFlyout({ alertId: 'a1', view: 'graph', pinnedAlertId: 'a1' });

      const [button] = await screen.findAllByTestId('trailAlertPin-a2');
      fireEvent.click(button);

      expect(onPinChange).toHaveBeenCalledTimes(1);
      expect(onPinChange).toHaveBeenCalledWith('a2', 'batch-exec-1');
    });

    it('unpins from the chip and from the pinned row, with the run the trail resolved to', async () => {
      mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      const { onPinChange } = renderFlyout({ alertId: 'a1', view: 'graph', pinnedAlertId: 'a1' });

      fireEvent.click(await screen.findByTestId('trailPinChipUnpin'));
      expect(onPinChange).toHaveBeenLastCalledWith(undefined, 'batch-exec-1');

      fireEvent.click(screen.getAllByTestId('trailAlertPin-a1')[0]);
      expect(onPinChange).toHaveBeenCalledTimes(2);
      expect(onPinChange).toHaveBeenLastCalledWith(undefined, 'batch-exec-1');
    });

    it('lists the group of the pinned alert first in the summary, and pins from its Details list', () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      const { onPinChange } = renderFlyout({
        batchExecutionId: 'batch-exec-1',
        view: 'summary',
        pinnedAlertId: 'a4',
      });

      const first = screen.getByTestId('trailSummaryGroup-0');
      expect(within(first).getByTestId('trailSummaryFocus-0')).toBeInTheDocument();
      fireEvent.click(within(first).getByRole('button', { name: 'Details' }));
      expect(within(first).getByTestId('trailSummaryAlert-a4')).toBeInTheDocument();
      const pinButton = within(first).getByTestId('trailAlertPin-a4');
      expect(pinButton).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(pinButton);
      expect(onPinChange).toHaveBeenCalledWith(undefined, 'batch-exec-1');
    });

    it('keeps the summary of the original trail: the pinned alert stays in its group', () => {
      mockUseTrailByBatch.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a1') }));
      renderFlyout({ batchExecutionId: 'batch-exec-1', view: 'summary', pinnedAlertId: 'a1' });

      expect(screen.getAllByTestId(/^trailSummaryGroup-\d+$/)).toHaveLength(3);
    });

    it('shows no pin control for a trail that is not available', () => {
      mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'unavailable', reason: 'not_triaged' }));
      renderFlyout({ alertId: 'a1', pinnedAlertId: 'a1' });

      expect(screen.queryAllByTestId(/^trailAlertPin-/)).toHaveLength(0);
    });
  });

  describe('opened from a proposal', () => {
    const openedFromProposal = {
      alertId: 'a4',
      openedFromProposalId: 'prop-1',
    };

    it('draws the whole trail on the graph: no chip, no split, no highlighted row', async () => {
      mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a4') }));
      renderFlyout({ ...openedFromProposal, view: 'graph' });

      await waitFor(() => expect(screen.getAllByTestId(/^trailNode-/).length).toBeGreaterThan(0));
      expect(screen.queryByTestId('trailPinChip')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodePinMark')).not.toBeInTheDocument();
      expect(screen.getAllByTestId('trailNode-classification')).toHaveLength(2);
      expect(document.querySelectorAll('[data-focus="true"]')).toHaveLength(0);
    });

    it('lists the group of the proposal first in the summary and marks no group', () => {
      // The server's focus alert a4 is the true positive, the last group of the graph.
      mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a4') }));
      renderFlyout({ ...openedFromProposal, view: 'summary' });

      const first = screen.getByTestId('trailSummaryGroup-0');
      expect(within(first).getByTestId('trailSummaryHeadline-0')).toHaveTextContent(
        'False positive'
      );
      expect(screen.queryByTestId(/^trailSummaryFocus-/)).not.toBeInTheDocument();
    });

    it('still pins an alert from a row, with the run the trail resolved to', async () => {
      mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a4') }));
      const { onPinChange } = renderFlyout({ ...openedFromProposal, view: 'graph' });

      const [button] = await screen.findAllByTestId('trailAlertPin-a2');
      fireEvent.click(button);

      expect(onPinChange).toHaveBeenCalledWith('a2', 'batch-exec-1');
    });

    it('is a pinned trail as before without a proposal', async () => {
      mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'trail', trail: forkedTrail('a4') }));
      renderFlyout({ alertId: 'a4', pinnedAlertId: 'a4', view: 'graph' });

      expect(await screen.findByTestId('trailPinChip')).toBeInTheDocument();
    });
  });
});
