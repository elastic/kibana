/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { KnowledgeGraph, KnowledgeNode } from '../knowledge_graph';
import { ExploreView, type ExploreViewProps } from './explore_view';
import { ArrivalClock, deriveBubbles, frameBox, layoutBubbles } from './explore_model';
import { MIN_ZOOM } from '../map_zoom';
import { fakeContext } from './explore_test_utils';

// jsdom has no PointerEvent: without it the pointer's position is lost.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventPolyfill;
}

const node = (
  partial: Partial<KnowledgeNode> & Pick<KnowledgeNode, 'id' | 'kind'>
): KnowledgeNode => ({
  label: partial.id.split(':')[1],
  certainty: 'unconfirmed',
  cluster: 'unowned',
  investigations: 0,
  sources: ['github'],
  ...partial,
});
const nodes = [
  node({ id: 'team:billing', kind: 'team', label: 'Platform Billing', cluster: 'team:billing' }),
  node({ id: 'service:checkout', kind: 'service', label: 'checkout-api', cluster: 'team:billing' }),
  node({ id: 'service:invoices', kind: 'service', cluster: 'team:billing' }),
  node({ id: 'incident:outage', kind: 'alert', label: 'Checkout outage' }),
];
const graph: KnowledgeGraph = {
  nodes,
  edges: [],
  byId: new Map(nodes.map((n) => [n.id, n])),
  neighbours: new Map(),
};
const HEIGHT = 400;

const sourceInfo = (source: string) => ({
  label: source === 'github' ? 'GitHub' : source,
  badge: { letter: 'G', color: '#333333' },
});

const renderView = (props: Partial<ExploreViewProps> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ExploreView
          mode="explore"
          graph={graph}
          height={HEIGHT}
          title="What we're finding"
          sourceInfo={sourceInfo}
          {...props}
        />
      </I18nProvider>
    </EuiProvider>
  );

/** Where a node is drawn on the canvas when the view fits everything (no pan or zoom yet). */
const screenPointOf = (id: string) => {
  const layout = layoutBubbles(deriveBubbles(graph));
  const t = frameBox(layout.bounds, 800, HEIGHT, { maxK: 1.2, minK: MIN_ZOOM / 3 });
  const place = layout.positions.get(id)!;
  return { clientX: place.x * t.k + t.x, clientY: place.y * t.k + t.y };
};
const clickNode = (id: string) => {
  const canvas = within(screen.getByTestId('nightshiftExploreCanvas')).getByRole('img');
  const point = screenPointOf(id);
  fireEvent.pointerDown(canvas, point);
  fireEvent.pointerUp(canvas, point);
};

let getContext: jest.SpyInstance;
beforeEach(() => {
  getContext = jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(() => fakeContext().ctx as unknown as RenderingContext);
});
afterEach(() => {
  getContext.mockRestore();
  window.innerWidth = 1024;
});

describe('ExploreView', () => {
  it('shows the title card and the rail with the real counts per type', () => {
    renderView({ kindCounts: { team: 54, service: 520 }, busy: true });
    expect(screen.getByTestId('nightshiftExploreTitleCard')).toHaveTextContent(
      "What we're finding"
    );
    expect(screen.getByTestId('nightshiftExploreBusy')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftExploreKindCount-team')).toHaveTextContent('54');
    expect(screen.getByTestId('nightshiftExploreKindCount-service')).toHaveTextContent('520');
    // Counted from the graph when no real count is given.
    expect(screen.getByTestId('nightshiftExploreKindCount-alert')).toHaveTextContent('1');
    expect(screen.getByTestId('nightshiftExploreRailTotal')).toHaveTextContent('575 found');
    expect(screen.getByTestId('nightshiftExploreTitleCount')).toHaveTextContent(
      '575 found · 3 kinds'
    );
  });

  it('shows a check once everything is in', () => {
    renderView({ done: true });
    expect(screen.getByTestId('nightshiftExploreDone')).toBeInTheDocument();
  });

  it('highlights a type, lists its newest, and clears again', () => {
    renderView();
    const services = screen.getByTestId('nightshiftExploreKind-service');
    fireEvent.click(services);
    expect(services).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('nightshiftExploreKind-all')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('nightshiftExploreSelectionCard')).toHaveTextContent('2');
    const recent = screen.getByTestId('nightshiftExploreRecent-service');
    expect(within(recent).getByText('checkout-api')).toBeInTheDocument();
    // Several at once.
    fireEvent.click(screen.getByTestId('nightshiftExploreKind-team'));
    expect(screen.getByTestId('nightshiftExploreKind-team')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(screen.getByTestId('nightshiftExploreKind-all'));
    expect(services).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('nightshiftExploreSelectionCard')).not.toBeInTheDocument();
  });

  it('labels each team bubble with its name, service count and sources', () => {
    renderView();
    expect(screen.getByTestId('nightshiftExploreCaption-team:billing')).toHaveTextContent(
      'Platform Billing2 services'
    );
  });

  it('explore: a click on a node opens it', () => {
    const onOpen = jest.fn();
    renderView({ onOpen });
    clickNode('service:checkout');
    expect(onOpen).toHaveBeenCalledWith('service:checkout');
  });

  it('onboarding: a click shows only the small card, never opens anything', () => {
    const onOpen = jest.fn();
    renderView({
      mode: 'onboarding',
      onOpen,
      renderCard: (picked) => <span>{picked.label}</span>,
    });
    clickNode('service:checkout');
    expect(onOpen).not.toHaveBeenCalled();
    const card = screen.getByTestId('nightshiftExploreNodeCard');
    expect(card).toHaveTextContent('checkout-api');
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    expect(within(card).queryAllByRole('link')).toHaveLength(0);
    // A rail row only points at its node.
    fireEvent.click(screen.getByTestId('nightshiftExploreKind-service'));
    fireEvent.click(screen.getByTestId('nightshiftExploreRecentRow-service:checkout'));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('lists what was just found, newest first', () => {
    const clock = new ArrivalClock(true);
    clock.add(['team:billing'], performance.now() - 5000);
    clock.add(['service:checkout'], performance.now() - 1000);
    renderView({ mode: 'onboarding', clock, arrivalsKey: 2 });
    const rows = within(screen.getByTestId('nightshiftExploreTicker')).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('checkout-api'),
      expect.stringContaining('Platform Billing'),
    ]);
    expect(rows[0]).toHaveTextContent('just now');
  });

  it('puts the rail under the map on narrow screens', () => {
    window.innerWidth = 500;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    renderView();
    expect(screen.getByTestId('nightshiftExploreRail')).toHaveAttribute('data-narrow', 'true');
  });

  it('keeps it beside the map on wide screens', () => {
    renderView();
    expect(screen.getByTestId('nightshiftExploreRail')).toHaveAttribute('data-narrow', 'false');
  });
});
