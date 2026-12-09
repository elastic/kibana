/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { KnowledgeGraph, KnowledgeNode } from '../knowledge_graph';
import { ExploreView, type ExploreViewProps } from './explore_view';
import { deriveBubbles, frameBox, layoutBubbles } from './explore_model';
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
afterEach(() => getContext.mockRestore());

describe('ExploreView', () => {
  it('keeps the canvas front and centre: a title chip, a slim type rail, no lists', () => {
    renderView({ kindCounts: { team: 54, service: 520 }, busy: true });
    expect(screen.getByTestId('nightshiftExploreTitleChip')).toHaveTextContent('575 found');
    expect(screen.getByTestId('nightshiftExploreBusy')).toBeInTheDocument();
    const rail = screen.getByTestId('nightshiftExploreRail');
    expect(screen.getByTestId('nightshiftExploreCanvas')).toContainElement(rail);
    // Icons with counts, no text rows and no lists.
    expect(within(rail).getByTestId('nightshiftExploreKindCount-team')).toHaveTextContent('54');
    expect(within(rail).getByTestId('nightshiftExploreKindCount-service')).toHaveTextContent('520');
    expect(within(rail).getByTestId('nightshiftExploreKindCount-alert')).toHaveTextContent('1');
    expect(within(rail).getByTestId('nightshiftExploreKind-service')).toHaveAccessibleName(
      'Services · 520'
    );
    expect(screen.queryAllByRole('list')).toHaveLength(0);
    expect(screen.queryByText('Just found')).not.toBeInTheDocument();
    // The rail filters by type only, never by source.
    expect(within(rail).queryByTestId(/nightshiftExploreSource-/)).not.toBeInTheDocument();
  });

  it('shows a check once everything is in, and each source as a logo with its state', () => {
    renderView({
      mode: 'onboarding',
      done: true,
      sources: [
        { id: 'github', label: 'GitHub', state: 'done' },
        { id: 'rootly', label: 'Rootly', state: 'scanning' },
      ],
    });
    expect(screen.getByTestId('nightshiftExploreDone')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftExploreSource-github')).toHaveAttribute(
      'data-state',
      'done'
    );
    expect(screen.getByTestId('nightshiftExploreSource-rootly')).toHaveAttribute(
      'data-state',
      'scanning'
    );
  });

  it('shows everything at first; a picked kind filters out the rest, more add, the last dropped shows all', () => {
    renderView();
    const caption = (id: string) => screen.queryByTestId(`nightshiftExploreCaption-${id}`);
    // No All icon; nothing pressed; every bubble there.
    expect(screen.queryByTestId('nightshiftExploreKind-all')).not.toBeInTheDocument();
    const services = screen.getByTestId('nightshiftExploreKind-service');
    const incidents = screen.getByTestId('nightshiftExploreKind-alert');
    expect(services).toHaveAttribute('aria-pressed', 'false');
    expect(caption('team:billing')).toBeInTheDocument();
    expect(caption('bubble:knowledge')).toBeInTheDocument();
    // Services only: the incident's Knowledge bubble goes; the team keeps its services' bubble.
    fireEvent.click(services);
    expect(services).toHaveAttribute('aria-pressed', 'true');
    expect(caption('bubble:knowledge')).not.toBeInTheDocument();
    expect(caption('team:billing')).toBeInTheDocument();
    // Incidents too: added back.
    fireEvent.click(incidents);
    expect(incidents).toHaveAttribute('aria-pressed', 'true');
    expect(caption('bubble:knowledge')).toBeInTheDocument();
    // Dropping both shows everything again.
    fireEvent.click(services);
    fireEvent.click(incidents);
    expect(services).toHaveAttribute('aria-pressed', 'false');
    expect(incidents).toHaveAttribute('aria-pressed', 'false');
    expect(caption('bubble:knowledge')).toBeInTheDocument();
    expect(caption('team:billing')).toBeInTheDocument();
  });

  it('labels each team bubble with its name, service count and every source that found it', () => {
    renderView();
    const caption = screen.getByTestId('nightshiftExploreCaption-team:billing');
    expect(caption).toHaveTextContent('Platform Billing2 services');
    // The team and its services were found by GitHub; one logo per source, not per record.
    expect(within(caption).getAllByTitle('GitHub')).toHaveLength(1);
  });

  it('puts a quiet note in the corner only when given one', () => {
    renderView();
    expect(screen.queryByTestId('nightshiftExploreNote')).not.toBeInTheDocument();
    renderView({ note: 'Showing the first 300 of 660 on the map' });
    expect(screen.getByTestId('nightshiftExploreNote')).toHaveTextContent('300 of 660');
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
  });

  it('onboarding is a showcase: none of the wiki controls, only a quiet fit button and full screen', () => {
    renderView({
      mode: 'onboarding',
      busy: true,
      controls: <span data-test-subj="nightshiftKnowledgeGroupBy">Group by</span>,
      onFullScreenChange: jest.fn(),
      toolbar: <span data-test-subj="nightshiftKnowledgeSearch">Search</span>,
      sources: [{ id: 'github', label: 'GitHub', state: 'scanning' }],
    });
    for (const id of [
      'nightshiftKnowledgeGroupBy',
      'nightshiftKnowledgeMapColourBy',
      'nightshiftExploreControls',
      'nightshiftKnowledgeSearch',
      'nightshiftKnowledgeStats',
      'nightshiftExploreZoomIn',
      'nightshiftExploreZoomOut',
    ]) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }
    expect(screen.getByTestId('nightshiftExploreFit')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftExploreFullScreen')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftExploreRail')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftExploreSources')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('onboarding goes full screen and exits again, still with no links or flyouts', () => {
    renderView({ mode: 'onboarding', renderCard: () => <span>card</span> });
    expect(screen.queryByTestId('nightshiftExploreFullScreenLayer')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftExploreFullScreen'));
    const layer = screen.getByTestId('nightshiftExploreFullScreenLayer');
    expect(within(layer).getByTestId('nightshiftExploreView')).toBeInTheDocument();
    expect(within(layer).queryAllByRole('link')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('nightshiftExploreFullScreen'));
    expect(screen.queryByTestId('nightshiftExploreFullScreenLayer')).not.toBeInTheDocument();
  });

  it('explore has the zoom stack with full screen', () => {
    renderView({ onFullScreenChange: jest.fn() });
    for (const id of [
      'nightshiftExploreZoomIn',
      'nightshiftExploreZoomOut',
      'nightshiftExploreFit',
      'nightshiftExploreFullScreen',
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
  });

  it('names what is tied to no team as such, not "Knowledge"', () => {
    renderView();
    expect(screen.getByTestId('nightshiftExploreCaption-bubble:knowledge')).toHaveTextContent(
      'Not tied to a team'
    );
  });
});
