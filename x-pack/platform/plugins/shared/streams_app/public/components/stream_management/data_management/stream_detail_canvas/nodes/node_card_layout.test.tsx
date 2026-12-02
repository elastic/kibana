/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NodeCardLayout } from './node_card_layout';

const LONG_NAME = 'application-logs-from-the-acme-shop-storefront-and-checkout-services';

const signalLabels = () => screen.queryAllByTestId('signalBadge').map((badge) => badge.textContent);

describe('NodeCardLayout', () => {
  it('lists the signals in one order, whatever order they are given in', () => {
    render(
      <NodeCardLayout
        title="logs-stuff"
        signals={['docs', 'traces', 'logs', 'metrics']}
        signalBadgeTestSubj="signalBadge"
      />
    );

    expect(signalLabels()).toEqual(['Logs', 'Metrics', 'Traces', 'Documents']);
  });

  it('keeps the signals row of a node with no signals, so the card keeps its height', () => {
    render(<NodeCardLayout title="logs-stuff" signalBadgeTestSubj="signalBadge" />);

    expect(screen.getByTestId('streamsCanvasNodeSignals')).toBeTruthy();
    expect(signalLabels()).toEqual([]);
  });

  it('keeps the full name in the card and shows it in a tooltip on hover', async () => {
    render(<NodeCardLayout title={LONG_NAME} signalBadgeTestSubj="signalBadge" />);

    const title = screen.getByTestId('streamsCanvasNodeTitle');
    expect(title.textContent).toBe(LONG_NAME);

    fireEvent.mouseOver(title);

    expect((await screen.findByRole('tooltip')).textContent).toBe(LONG_NAME);
  });

  it('shows the name tooltip on keyboard focus', async () => {
    render(<NodeCardLayout title={LONG_NAME} signalBadgeTestSubj="signalBadge" />);

    act(() => screen.getByTestId('streamsCanvasNodeTitle').focus());

    expect((await screen.findByRole('tooltip')).textContent).toBe(LONG_NAME);
  });

  it('shows the full subtitle in a tooltip on hover', async () => {
    render(
      <NodeCardLayout
        title="logs-stuff"
        subtitle="Application logs retained in Elasticsearch."
        signalBadgeTestSubj="signalBadge"
        subtitleTestSubj="subtitle"
      />
    );

    fireEvent.mouseOver(screen.getByTestId('subtitle'));

    expect((await screen.findByRole('tooltip')).textContent).toBe(
      'Application logs retained in Elasticsearch.'
    );
  });

  it('shows the icon only when the node has one', () => {
    const { rerender } = render(
      <NodeCardLayout title="logs-stuff" iconType="database" signalBadgeTestSubj="signalBadge" />
    );
    expect(screen.queryByTestId('streamsCanvasNodeIcon')).not.toBeNull();

    rerender(<NodeCardLayout title="logs-stuff" signalBadgeTestSubj="signalBadge" />);
    expect(screen.queryByTestId('streamsCanvasNodeIcon')).toBeNull();
  });

  it('renders the stats footer after the rows', () => {
    render(
      <NodeCardLayout title="logs-stuff" signalBadgeTestSubj="signalBadge">
        <div data-test-subj="footer" />
      </NodeCardLayout>
    );

    expect(screen.queryByTestId('footer')).not.toBeNull();
  });
});
