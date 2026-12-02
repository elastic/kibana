/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TrailNode } from '@kbn/alertzero-common';
import { TrailNodeFrame } from './trail_node_frame';
import { TrailNodeCardContent } from './trail_node_card';
import { TrailPanelContext } from './trail_panel_context';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import { batchNode, evidenceNode } from './__fixtures__/trail_fixtures';

jest.mock('../../../hooks/use_kibana_time_zone', () => ({ useKibanaTimeZone: () => 'UTC' }));

const renderCard = (node: TrailNode, openNodeId?: string, withProvider = true) => {
  const openPanel = jest.fn();
  const card = <TrailNodeCardContent node={node} />;
  renderWithProviders(
    withProvider ? (
      <TrailPanelContext.Provider value={{ openPanel, openNodeId }}>
        {card}
      </TrailPanelContext.Provider>
    ) : (
      card
    )
  );
  return { openPanel };
};

describe('a card that opens the inline panel', () => {
  it('opens it with a click anywhere on the card', async () => {
    const { openPanel } = renderCard(evidenceNode());

    await userEvent.click(screen.getByTestId('trailNodeSubtitle'));
    expect(openPanel).toHaveBeenCalledTimes(1);
    expect(openPanel).toHaveBeenLastCalledWith('evidence');

    await userEvent.click(screen.getByTestId('trailNodeNotes'));
    expect(openPanel).toHaveBeenCalledTimes(2);

    await userEvent.click(screen.getByTestId('trailNode-evidence'));
    expect(openPanel).toHaveBeenCalledTimes(3);
  });

  it('exposes its title as one button that opens the panel once, from the pointer', async () => {
    const { openPanel } = renderCard(evidenceNode());

    const button = screen.getByRole('button', { name: 'Evidence' });
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);

    // The click is the button's own: the card-level handler ignores it, so the panel is not asked twice.
    expect(openPanel).toHaveBeenCalledTimes(1);
    expect(openPanel).toHaveBeenCalledWith('evidence');
  });

  it.each<[string, string]>([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('opens it with %s on the focused card', async (_name, keys) => {
    const { openPanel } = renderCard(evidenceNode());

    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Evidence' })).toHaveFocus();
    await userEvent.keyboard(keys);

    expect(openPanel).toHaveBeenCalledTimes(1);
    expect(openPanel).toHaveBeenCalledWith('evidence');
  });

  it('says it is expanded while its panel is open', () => {
    renderCard(evidenceNode(), 'evidence');

    expect(screen.getByRole('button', { name: 'Evidence' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
  });

  it('does not nest an interactive element in another', () => {
    renderCard(evidenceNode());

    // The card itself is not a button or a link (it only carries the pointer): its title is the one control.
    expect(screen.getByTestId('trailNode-evidence')).toHaveAttribute('role', 'presentation');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button').querySelector('a, button, [role="button"]')).toBeNull();
  });

  describe('with a link on its title', () => {
    const renderFrame = () => {
      const openPanel = jest.fn();
      renderWithProviders(
        <TrailPanelContext.Provider value={{ openPanel }}>
          <TrailNodeFrame
            node={evidenceNode()}
            title="Evidence"
            subtitle="gcp processes"
            href="https://example.test/run"
          />
        </TrailPanelContext.Provider>
      );
      return { openPanel };
    };

    it('does not open the panel when the title link is clicked', async () => {
      const { openPanel } = renderFrame();

      const link = screen.getByRole('link', { name: /Evidence/ });
      // The link keeps its own behaviour: the test does not navigate.
      link.addEventListener('click', (event) => event.preventDefault());
      await userEvent.click(link);

      expect(openPanel).not.toHaveBeenCalled();
    });

    it('opens it from the rest of the card, and keeps the title a link, not a button', async () => {
      const { openPanel } = renderFrame();

      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('trailNodeSubtitle'));

      expect(openPanel).toHaveBeenCalledTimes(1);
      expect(openPanel).toHaveBeenCalledWith('evidence');
    });
  });

  it('is not a button and does not open anything for an unavailable node, which has no content to show', async () => {
    const { openPanel } = renderCard(
      evidenceNode({ status: 'unavailable', unavailableReason: 'evidence_unreadable' })
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('trailNode-evidence'));

    expect(openPanel).not.toHaveBeenCalled();
  });

  it('is not a button and does not open anything for a node that has no panel', async () => {
    const { openPanel } = renderCard(batchNode());

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('trailNode-triage_batch'));

    expect(openPanel).not.toHaveBeenCalled();
  });

  it('is a plain card without a panel context', async () => {
    renderCard(evidenceNode(), undefined, false);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('trailNode-evidence'));
    expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('Evidence');
  });
});
