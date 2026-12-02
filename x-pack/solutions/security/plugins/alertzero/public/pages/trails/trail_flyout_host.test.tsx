/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './graph/__fixtures__/react_flow_test_setup';
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { TrailResolution } from '@kbn/alertzero-common';
import { useTrailByAlert, useTrailByBatch } from '../../hooks/use_trails_api';
import { TrailFlyoutHost } from './trail_flyout_host';
import { renderWithProviders } from './graph/__fixtures__/render_with_providers';
import { forkedTrail } from './graph/__fixtures__/trail_fixtures';

jest.mock('../../hooks/use_trails_api');

const mockUseTrailByBatch = useTrailByBatch as jest.Mock;
const mockUseTrailByAlert = useTrailByAlert as jest.Mock;

const idle = { data: undefined, isLoading: false, error: null, refetch: jest.fn() };
const loaded = (data: TrailResolution) => ({ ...idle, data });

const BATCH_ID = 'batch-exec-1';

/** Serves the trail by alert id, or by batch id, like the two endpoints do. */
const serveTrail = () => {
  const resolution = loaded({ kind: 'trail', trail: forkedTrail('a1') });
  mockUseTrailByAlert.mockImplementation((alertId?: string) => (alertId ? resolution : idle));
  mockUseTrailByBatch.mockImplementation((batchId?: string) => (batchId ? resolution : idle));
};

const renderHost = (alertId = 'a1') => {
  const onClose = jest.fn();
  const utils = renderWithProviders(<TrailFlyoutHost alertId={alertId} onClose={onClose} />);
  return { ...utils, onClose };
};

const openGraph = async () => {
  fireEvent.click(screen.getByTestId('trailFlyoutTab-graph'));
  await waitFor(() => expect(screen.getAllByTestId(/^trailNode-/).length).toBeGreaterThan(0));
};

describe('trail_flyout_host', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseTrailByBatch.mockReturnValue(idle);
    mockUseTrailByAlert.mockReturnValue(idle);
  });

  it('opens the trail of the alert on the Summary tab with the alert pinned', async () => {
    serveTrail();
    renderHost('a1');

    expect(mockUseTrailByAlert).toHaveBeenCalledWith('a1');
    expect(mockUseTrailByBatch).toHaveBeenCalledWith(undefined, 'a1');
    expect(screen.getByTestId('trailFlyoutTab-summary')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('trailSummary')).toBeInTheDocument();
    expect(screen.getByTestId('trailFlyoutReference')).toHaveTextContent('Alert a1');

    await openGraph();
    const chip = await screen.findByTestId('trailPinChip');
    expect(within(chip).getByTestId('trailPinChipAlertId-a1')).toBeInTheDocument();
  });

  it('switches between the Summary and the Full trail tabs', async () => {
    serveTrail();
    renderHost();

    await openGraph();
    expect(screen.getByTestId('trailFlyoutTab-graph')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('trailSummary')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('trailFlyoutTab-summary'));
    expect(screen.getByTestId('trailFlyoutTab-summary')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('trailSummary')).toBeInTheDocument();
  });

  it('keeps showing the same run once the alert is unpinned', async () => {
    serveTrail();
    renderHost('a1');
    await openGraph();

    fireEvent.click(await screen.findByTestId('trailPinChipUnpin'));

    // The trail is now loaded by the run it resolved to, and the alert is no longer a lookup key.
    await waitFor(() => expect(mockUseTrailByBatch).toHaveBeenLastCalledWith(BATCH_ID, undefined));
    expect(mockUseTrailByAlert).toHaveBeenLastCalledWith(undefined);
    expect(screen.queryByTestId('trailPinChip')).not.toBeInTheDocument();
    expect(screen.getByTestId('trailGraph')).toBeInTheDocument();
    expect(screen.getByTestId('trailFlyoutReference')).toHaveTextContent(`Triage run ${BATCH_ID}`);
  });

  it('pins another alert of the same run by the run id', async () => {
    serveTrail();
    renderHost('a1');
    await openGraph();

    const [pinA2] = await screen.findAllByTestId('trailAlertPin-a2');
    fireEvent.click(pinA2);

    await waitFor(() => expect(mockUseTrailByBatch).toHaveBeenLastCalledWith(BATCH_ID, undefined));
    expect(mockUseTrailByAlert).toHaveBeenLastCalledWith(undefined);
    const chip = await screen.findByTestId('trailPinChip');
    expect(within(chip).getByTestId('trailPinChipAlertId-a2')).toBeInTheDocument();
  });

  it('turns "only this alert\'s path" on and off, and drops it with the pin', async () => {
    serveTrail();
    renderHost('a4');
    await openGraph();
    expect(screen.getAllByTestId('trailAlertRow-a1').length).toBeGreaterThan(0);

    fireEvent.click(await screen.findByTestId('trailPinOnlySwitch'));
    await waitFor(() => expect(screen.queryByTestId('trailAlertRow-a1')).not.toBeInTheDocument());
    expect(screen.getByTestId('trailPinOnlySwitch')).toBeChecked();

    fireEvent.click(screen.getByTestId('trailPinChipUnpin'));
    await waitFor(() =>
      expect(screen.getAllByTestId('trailAlertRow-a1').length).toBeGreaterThan(0)
    );
  });

  it('asks its owner to close when the flyout close button is clicked', () => {
    serveTrail();
    const { onClose } = renderHost();

    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the flyout explanation for an alert without a trail, and no error of its own', () => {
    mockUseTrailByAlert.mockReturnValue(loaded({ kind: 'unavailable', reason: 'not_triaged' }));
    renderHost();

    expect(screen.getByTestId('trailFlyoutUnavailable')).toHaveAttribute(
      'data-reason',
      'not_triaged'
    );
    expect(screen.queryByTestId('trailFlyoutError')).not.toBeInTheDocument();
  });

  it('keeps its state locally: it reads and writes neither the URL nor the history', async () => {
    serveTrail();
    // A Trails page URL that names another alert, a pin and the graph: none of it may leak in.
    window.history.replaceState({}, '', '/?alert=other&pin=other&view=graph&only=1');
    const pushState = jest.spyOn(window.history, 'pushState');
    const replaceState = jest.spyOn(window.history, 'replaceState');
    const hrefBefore = window.location.href;

    renderHost('a1');
    expect(mockUseTrailByAlert).toHaveBeenCalledWith('a1');
    expect(screen.getByTestId('trailFlyoutTab-summary')).toHaveAttribute('aria-selected', 'true');
    await openGraph();
    expect(
      within(await screen.findByTestId('trailPinChip')).getByTestId('trailPinChipAlertId-a1')
    ).toBeInTheDocument();
    const [pinA2] = await screen.findAllByTestId('trailAlertPin-a2');
    fireEvent.click(pinA2);
    fireEvent.click(await screen.findByTestId('trailPinOnlySwitch'));
    fireEvent.click(await screen.findByTestId('trailPinChipUnpin'));
    fireEvent.click(screen.getByTestId('trailFlyoutTab-summary'));

    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(window.location.href).toBe(hrefBefore);
    pushState.mockRestore();
    replaceState.mockRestore();
    window.history.replaceState({}, '', '/');
  });
});
