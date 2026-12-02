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
import { NODE_HEADER_HEIGHT } from './trail_node_layout';
import { getTrailNodeDataSize } from './trail_view_model';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import {
  batchNode,
  evidenceNode,
  investigationNode,
  recordedInvestigationNode,
} from './__fixtures__/trail_fixtures';

jest.mock('../../../hooks/use_kibana_time_zone', () => ({ useKibanaTimeZone: () => 'UTC' }));

const renderCard = (node: TrailNode, openNodeId?: string, withProvider = true) => {
  const openPanel = jest.fn();
  const card = <TrailNodeCardContent node={node} />;
  const utils = renderWithProviders(
    withProvider ? (
      <TrailPanelContext.Provider value={{ openPanel, openNodeId }}>
        {card}
      </TrailPanelContext.Provider>
    ) : (
      card
    )
  );
  return { openPanel, rerender: utils.rerender };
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

  describe('the details cue', () => {
    const getCue = () => screen.getByRole('button', { name: 'Show details of Evidence' });

    it('is one always-visible icon button in the header, a popup trigger that names its card', () => {
      renderCard(evidenceNode());

      const cue = getCue();
      expect(cue).toBe(screen.getByTestId('trailNodePanelCue'));
      expect(screen.getByTestId('trailNodeHeader')).toContainElement(cue);
      expect(cue).toHaveAttribute('aria-haspopup', 'dialog');
      expect(cue).toHaveAttribute('aria-expanded', 'false');
      expect(cue).toHaveAttribute('data-trail-panel-trigger', 'evidence');
      expect(screen.getAllByRole('button')).toHaveLength(1);
    });

    it('says it is expanded exactly while its own panel is open', () => {
      const { rerender } = renderCard(evidenceNode(), 'evidence');
      expect(getCue()).toHaveAttribute('aria-expanded', 'true');

      rerender(
        <TrailPanelContext.Provider value={{ openPanel: jest.fn(), openNodeId: 'another-node' }}>
          <TrailNodeCardContent node={evidenceNode()} />
        </TrailPanelContext.Provider>
      );
      expect(getCue()).toHaveAttribute('aria-expanded', 'false');
    });

    it('shows the tooltip "Show details" on hover', async () => {
      renderCard(evidenceNode());

      await userEvent.hover(getCue());
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Show details');
    });

    it('opens the panel once when clicked, and the card does not open it a second time', async () => {
      const { openPanel } = renderCard(evidenceNode());

      await userEvent.click(getCue());

      expect(openPanel).toHaveBeenCalledTimes(1);
      expect(openPanel).toHaveBeenCalledWith('evidence');
    });

    it.each<[string, string]>([
      ['Enter', '{Enter}'],
      ['Space', ' '],
    ])('opens the panel with %s once the keyboard reached it', async (_name, keys) => {
      const { openPanel } = renderCard(evidenceNode());

      await userEvent.tab();
      expect(getCue()).toHaveFocus();
      await userEvent.keyboard(keys);

      expect(openPanel).toHaveBeenCalledTimes(1);
      expect(openPanel).toHaveBeenCalledWith('evidence');
    });

    it('is the one control of the card: the card is not interactive content around it', () => {
      renderCard(evidenceNode());

      expect(screen.getByTestId('trailNode-evidence')).toHaveAttribute('role', 'presentation');
      expect(screen.getByRole('button').querySelector('a, button, [role="button"]')).toBeNull();
    });

    it('leaves the card the same size, with the same header height', () => {
      const withCue = renderCard(evidenceNode());
      const wrapper = screen.getByTestId('trailNode-evidence').parentElement as HTMLElement;
      const { width, height } = getTrailNodeDataSize(evidenceNode());
      expect(wrapper).toHaveStyleRule('width', `${width}px`);
      expect(wrapper).toHaveStyleRule('height', `${height}px`);
      expect(screen.getByTestId('trailNodeHeader')).toHaveStyleRule(
        'height',
        `${NODE_HEADER_HEIGHT}px`
      );
      expect(withCue.openPanel).not.toHaveBeenCalled();
    });

    it('keeps the title and subtitle truncating beside the cue', () => {
      renderCard(evidenceNode());

      const textColumn = screen.getByTestId('trailNodeSubtitle').parentElement as HTMLElement;
      expect(textColumn).toHaveStyleRule('min-width', '0');
      expect(textColumn).toHaveStyleRule('flex', '1');
    });
  });

  it('shows its title as plain text: not a button, not a popup trigger, not the focus-return target', () => {
    renderCard(evidenceNode());

    const title = screen.getByTestId('trailNodeTitle');
    expect(title).toHaveTextContent('Evidence');
    expect(title.closest('button, a, [role="button"]')).toBeNull();
    expect(title.closest('[aria-haspopup]')).toBeNull();
    expect(title.closest('[data-trail-panel-trigger]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Evidence' })).not.toBeInTheDocument();
  });

  it('opens the panel from the card body, as before', async () => {
    const { openPanel } = renderCard(evidenceNode());

    await userEvent.click(screen.getByTestId('trailNodeTitle'));
    expect(openPanel).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByTestId('trailNodeSubtitle'));
    expect(openPanel).toHaveBeenCalledTimes(2);
    expect(openPanel).toHaveBeenLastCalledWith('evidence');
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

    it('keeps the title a link, not a button, and opens the panel from the rest of the card and the cue', async () => {
      const { openPanel } = renderFrame();

      expect(screen.getAllByRole('button')).toHaveLength(1);
      expect(screen.getByRole('button')).toBe(screen.getByTestId('trailNodePanelCue'));
      expect(screen.getByRole('link', { name: /Evidence/ })).not.toHaveAttribute('aria-haspopup');
      await userEvent.click(screen.getByTestId('trailNodeSubtitle'));
      expect(openPanel).toHaveBeenCalledTimes(1);

      await userEvent.click(screen.getByTestId('trailNodePanelCue'));
      expect(openPanel).toHaveBeenCalledTimes(2);
      expect(openPanel).toHaveBeenLastCalledWith('evidence');
    });
  });

  it('is not a button and does not open anything for an unavailable node, which has no content to show', async () => {
    const { openPanel } = renderCard(
      evidenceNode({ status: 'unavailable', unavailableReason: 'evidence_unreadable' })
    );

    expect(screen.queryByTestId('trailNodePanelCue')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('trailNode-evidence'));

    expect(openPanel).not.toHaveBeenCalled();
  });

  it('is not a button and does not open anything for a node that has no panel', async () => {
    const { openPanel } = renderCard(batchNode());

    expect(screen.queryByTestId('trailNodePanelCue')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('trailNode-triage_batch'));

    expect(openPanel).not.toHaveBeenCalled();
  });

  describe('an Investigation card', () => {
    it.each<[string, TrailNode]>([
      ['with a summary', investigationNode('inv-1', { summary: 'It found a login burst.' })],
      ['with entities', investigationNode('inv-1', { entities: [{ id: 'e1', name: 'host-1' }] })],
      ['with events', investigationNode('inv-1', { activity: { eventCount: 3, events: [] } })],
      ['of the real conversation', recordedInvestigationNode('inv-1')],
    ])('has the cue when it recorded something %s, and it opens the panel', async (_name, node) => {
      const { openPanel } = renderCard(node);

      const cue = screen.getByRole('button', { name: 'Show details of Investigation' });
      expect(cue).toBe(screen.getByTestId('trailNodePanelCue'));
      expect(cue).toHaveAttribute('aria-haspopup', 'dialog');

      await userEvent.click(cue);
      expect(openPanel).toHaveBeenCalledTimes(1);
      expect(openPanel).toHaveBeenLastCalledWith(node.id);
    });

    it('opens the panel from the card body as well', async () => {
      const { openPanel } = renderCard(recordedInvestigationNode('inv-1'));

      await userEvent.click(screen.getByTestId('trailNodeNotes'));

      expect(openPanel).toHaveBeenCalledTimes(1);
      expect(openPanel).toHaveBeenLastCalledWith('investigation:inv-1');
    });

    it('says it is expanded exactly while its own panel is open', () => {
      renderCard(recordedInvestigationNode('inv-1'), 'investigation:inv-1');

      expect(screen.getByTestId('trailNodePanelCue')).toHaveAttribute('aria-expanded', 'true');
    });

    it.each<[string, TrailNode]>([
      ['that recorded nothing', investigationNode('inv-1')],
      [
        'whose details could not be read and that has no summary',
        investigationNode('inv-1', {
          detailsUnavailableReason: 'investigation_details_unreadable',
        }),
      ],
      [
        'that is unavailable, whatever it carries',
        recordedInvestigationNode('inv-1', {}, { status: 'unavailable' }),
      ],
    ])('has no cue and does not open anything for an Investigation %s', async (_name, node) => {
      const { openPanel } = renderCard(node);

      expect(screen.queryByTestId('trailNodePanelCue')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('trailNode-investigation'));
      expect(openPanel).not.toHaveBeenCalled();
    });
  });

  it('keeps the Investigation title the link to its chat, never a panel trigger', () => {
    renderCard(investigationNode('inv-1', { summary: 'It found a login burst.' }));

    const link = screen.getByRole('link', { name: /Investigation/ });
    expect(link).toHaveAttribute('href', expect.stringContaining('inv-1'));
    expect(link).not.toHaveAttribute('aria-haspopup');
    expect(link).not.toHaveAttribute('data-trail-panel-trigger');
  });

  it('is a plain card without a panel context', async () => {
    renderCard(evidenceNode(), undefined, false);

    expect(screen.queryByTestId('trailNodePanelCue')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('trailNode-evidence'));
    expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('Evidence');
  });
});
