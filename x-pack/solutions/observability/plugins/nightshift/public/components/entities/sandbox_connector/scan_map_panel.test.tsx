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
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  EMPTY_SCAN_COUNTS,
  type ScanFeedNode,
  type ScanState,
} from '@kbn/nightshift-investigations-plugin/common';
import { emptyFeed, feedToGraph, mergeFeed, type FeedState } from './scan_feed';
import { cardContext, resetScanMapPanelState, ScanMapPanel } from './scan_map_panel';
import { fakeContext } from '../../../pages/knowledge/wiki/explore/explore_test_utils';
import {
  deriveBubbles,
  frameBox,
  layoutBubbles,
} from '../../../pages/knowledge/wiki/explore/explore_model';
import { MIN_ZOOM } from '../../../pages/knowledge/wiki/map_zoom';
import { useScanFeed, type ScanFeed } from './use_scan_feed';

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

jest.mock('./use_scan_feed', () => ({ useScanFeed: jest.fn() }));

const node = (
  partial: Partial<ScanFeedNode> & Pick<ScanFeedNode, 'id' | 'kind'>
): ScanFeedNode => ({
  name: partial.id.split(':')[1],
  source: 'github',
  sources: ['github'],
  scan_id: 'scan-gh',
  scan_ids: ['scan-gh'],
  ...partial,
});
const scan = (
  scan_id: string,
  source: 'github' | 'pagerduty',
  state: ScanState,
  services: number,
  needOwner = 0
) => ({
  scan_id,
  source,
  connector_id: source,
  state,
  counts: {
    ...EMPTY_SCAN_COUNTS,
    services,
    teams: source === 'pagerduty' ? 1 : 0,
    services_needing_owner: needOwner,
  },
  truncated: false,
});

const feedOf = (state: ScanState, truncated = false): FeedState => {
  const scans = [scan('scan-gh', 'github', state, 2, 1), scan('scan-pd', 'pagerduty', state, 0)];
  const first = mergeFeed(emptyFeed(), {
    nodes: [
      node({ id: 'team:sre', kind: 'team' }),
      node({ id: 'service:api', kind: 'service', owner_team_id: 'team:sre' }),
      node({ id: 'service:db', kind: 'service' }),
    ],
    cursor: '3',
    has_more: false,
    scans,
    truncated,
  });
  // PagerDuty finds the same team: a node found by two sources.
  return mergeFeed(first.state, {
    nodes: [
      node({
        id: 'team:sre',
        kind: 'team',
        source: 'pagerduty',
        sources: ['pagerduty'],
        scan_id: 'scan-pd',
        scan_ids: ['scan-pd'],
      }),
    ],
    cursor: '4',
    has_more: false,
    scans,
    truncated,
  }).state;
};

const setFeed = (feed: Partial<ScanFeed>) =>
  jest.mocked(useScanFeed).mockReturnValue({
    scanIds: [],
    feed: emptyFeed(),
    entering: new Set(),
    pulsing: new Set(),
    ...feed,
  });

let pathname = '';
const Probe = () => {
  const location = useLocation();
  pathname = location.pathname;
  return null;
};
const renderPanel = (alwaysShow = false) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <MemoryRouter initialEntries={['/onboarding']}>
          <ScanMapPanel alwaysShow={alwaysShow} />
          <Probe />
        </MemoryRouter>
      </I18nProvider>
    </EuiProvider>
  );

let getContext: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  resetScanMapPanelState();
  getContext = jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(() => fakeContext().ctx as unknown as RenderingContext);
});
afterEach(() => getContext.mockRestore());

/** Clicks a node where the canvas draws it before anyone pans or zooms. */
const clickNode = (feed: FeedState, id: string) => {
  const layout = layoutBubbles(deriveBubbles(feedToGraph(feed)));
  const t = frameBox(layout.bounds, 800, 440, { maxK: 1.2, minK: MIN_ZOOM / 3 });
  const place = layout.positions.get(id)!;
  const point = { clientX: place.x * t.k + t.x, clientY: place.y * t.k + t.y };
  const canvas = within(screen.getByTestId('nightshiftExploreCanvas')).getByRole('img');
  fireEvent.pointerDown(canvas, point);
  fireEvent.pointerUp(canvas, point);
};

describe('ScanMapPanel', () => {
  it('is hidden until a scan runs or finishes in this visit', () => {
    setFeed({});
    renderPanel();
    expect(screen.queryByTestId('nightshiftScanMapPanel')).not.toBeInTheDocument();
  });

  it('shows at once with alwaysShow, exploring on an empty canvas, with no scan yet', () => {
    setFeed({});
    renderPanel(true);
    const panel = screen.getByTestId('nightshiftScanMapPanel');
    expect(screen.getByTestId('nightshiftExploreCanvas')).toBeInTheDocument();
    expect(panel).toHaveTextContent("What we're finding");
    expect(screen.getByTestId('nightshiftScanMapSummary')).toHaveTextContent('Exploring…');
    expect(panel).not.toHaveTextContent('Nothing found yet');
    expect(screen.queryByTestId('nightshiftScanMapSeeAll')).not.toBeInTheDocument();
  });

  it('keeps the same panel when the first scan arrives with alwaysShow', () => {
    setFeed({});
    const view = renderPanel(true);
    const before = screen.getByTestId('nightshiftScanMapPanel');
    setFeed({ scanIds: ['scan-gh'], feed: feedOf('running') });
    view.rerender(
      <EuiProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={['/onboarding']}>
            <ScanMapPanel alwaysShow />
            <Probe />
          </MemoryRouter>
        </I18nProvider>
      </EuiProvider>
    );
    expect(screen.getByTestId('nightshiftScanMapPanel')).toBe(before);
    expect(screen.getByTestId('nightshiftScanMapSummary')).not.toHaveTextContent('Exploring…');
  });

  it('shows one live picture for every source while they scan: sources, summary, types', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('running') });
    renderPanel();
    expect(screen.getByTestId('nightshiftScanMapPanel')).toHaveTextContent("What we're finding");
    // Each connected source: its logo and state on the title chip, never a filter.
    expect(screen.getByTestId('nightshiftExploreSource-github')).toHaveAttribute(
      'title',
      'GitHub · scanning · 2 services'
    );
    expect(screen.getByTestId('nightshiftExploreSource-pagerduty')).toHaveAttribute(
      'data-state',
      'scanning'
    );
    // One title: the panel's header, none repeated on the canvas.
    expect(screen.getAllByText("What we're finding")).toHaveLength(1);
    expect(screen.getByTestId('nightshiftScanMapSummary')).toHaveTextContent(
      '2 sources · 1 team (1 found in more than one) · 2 services · 1 need an owner · 2 still scanning'
    );
    expect(screen.getByTestId('nightshiftExploreView')).toHaveAttribute('data-mode', 'onboarding');
    expect(screen.getByTestId('nightshiftExploreBusy')).toBeInTheDocument();
    // The rail counts are the scans' own, by type, with onboarding's names.
    expect(screen.getByTestId('nightshiftExploreKind-team')).toHaveAccessibleName('Teams · 1');
    expect(screen.getByTestId('nightshiftExploreKindCount-team')).toHaveTextContent('1');
    expect(screen.getByTestId('nightshiftExploreKindCount-service')).toHaveTextContent('2');
    // The team bubble names the team and what it owns.
    expect(screen.getByTestId('nightshiftExploreCaption-team:sre')).toHaveTextContent(
      'sre1 service'
    );
    // Found by GitHub and PagerDuty: one bubble showing both.
    const caption = screen.getByTestId('nightshiftExploreCaption-team:sre');
    expect(within(caption).getByTitle('GitHub')).toBeInTheDocument();
    expect(within(caption).getByTitle('PagerDuty')).toBeInTheDocument();
    // No hand-off while the scans run.
    expect(screen.queryByTestId('nightshiftScanMapSeeAll')).not.toBeInTheDocument();
  });

  it('shows done sources and no "still scanning" once the scans end', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('done') });
    renderPanel();
    expect(screen.getByTestId('nightshiftExploreSource-github')).toHaveAttribute(
      'data-state',
      'done'
    );
    expect(screen.getByTestId('nightshiftScanMapSummary')).not.toHaveTextContent('still scanning');
    expect(screen.getByTestId('nightshiftExploreDone')).toBeInTheDocument();
  });

  it('headlines what is drawn, never the scans larger counts, and notes the map size only when it is capped', () => {
    const real = (cap: boolean): FeedState => {
      const cards = [
        {
          ...scan('scan-pd', 'pagerduty', 'running', 519, 40),
          counts: { ...EMPTY_SCAN_COUNTS, teams: 141, services: 519, services_needing_owner: 40 },
        },
      ];
      const nodes = Array.from({ length: cap ? 300 : 3 }, (_, i) =>
        node({ id: `service:s${i}`, kind: 'service', source: 'pagerduty', sources: ['pagerduty'] })
      );
      return mergeFeed(emptyFeed(), {
        nodes,
        cursor: '1',
        has_more: false,
        scans: cards,
        truncated: cap,
      }).state;
    };
    setFeed({ scanIds: ['scan-pd'], feed: real(true) });
    const { unmount } = renderPanel();
    expect(screen.getByTestId('nightshiftExploreSource-pagerduty')).toHaveAttribute(
      'title',
      'PagerDuty · scanning · 300 services'
    );
    expect(screen.getByTestId('nightshiftScanMapSummary')).toHaveTextContent(
      '1 source · 0 teams · 300 services · 300 need an owner · 1 still scanning'
    );
    // A quiet note inside the canvas, only when the map is cut short.
    expect(screen.getByTestId('nightshiftExploreNote')).toHaveTextContent(
      'Showing the first 300 of 660 on the map'
    );
    unmount();
    setFeed({ scanIds: ['scan-pd'], feed: real(false) });
    renderPanel();
    expect(screen.queryByTestId('nightshiftExploreNote')).not.toBeInTheDocument();
  });

  it('shows Exploring with no counts while the scan has counts but nothing is drawn', () => {
    const counted = mergeFeed(emptyFeed(), {
      nodes: [],
      cursor: '0',
      has_more: false,
      scans: [scan('scan-gh', 'github', 'running', 300)],
      truncated: false,
    }).state;
    setFeed({ scanIds: ['scan-gh'], feed: counted });
    renderPanel();
    expect(screen.getByTestId('nightshiftScanMapSummary')).toHaveTextContent('Exploring…');
    expect(screen.queryByText(/300/)).not.toBeInTheDocument();
  });

  it('shows the empty canvas and title card, with no explaining, while nothing is found yet', () => {
    setFeed({ scanIds: ['scan-gh'], feed: emptyFeed() });
    renderPanel();
    expect(screen.getByTestId('nightshiftExploreCanvas')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftExploreTitleChip')).toHaveTextContent('0 found');
    expect(screen.queryByTestId('nightshiftExploreNote')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftScanMapEmpty')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftScanMapPanel')).not.toHaveTextContent('Nothing found yet');
  });

  it('shows a small read-only card for the node you pick, and nothing to act on', () => {
    const feed = feedOf('running');
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed });
    renderPanel();
    clickNode(feed, 'service:api');
    const card = screen.getByTestId('nightshiftScanMapNodeCard');
    expect(card).toHaveTextContent('api');
    expect(card).toHaveTextContent('Service');
    expect(card).toHaveTextContent('Found in GitHub');
    expect(card).toHaveTextContent('Owned by sre');
    const shell = screen.getByTestId('nightshiftExploreNodeCard');
    expect(within(shell).queryAllByRole('button')).toHaveLength(0);
    expect(within(shell).queryAllByRole('link')).toHaveLength(0);
    // Nothing navigated.
    expect(pathname).toBe('/onboarding');
  });

  it('gives one line of context per kind', () => {
    const graph = feedToGraph(feedOf('running'));
    expect(cardContext(graph.byId.get('team:sre')!, graph)).toBe('Owns 1 service');
    expect(cardContext(graph.byId.get('service:api')!, graph)).toBe('Owned by sre');
    expect(cardContext(graph.byId.get('service:db')!, graph)).toBe('No owner yet');
  });

  it('names every source that found a node on its card', () => {
    const feed = feedOf('running');
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed });
    renderPanel();
    clickNode(feed, 'team:sre');
    expect(screen.getByTestId('nightshiftScanMapNodeCardSources')).toHaveTextContent(
      'Found in GitHub and PagerDuty'
    );
  });

  it('has no hand-off link once the scans are done, and offers full screen', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('done') });
    renderPanel();
    expect(screen.queryByTestId('nightshiftScanMapSeeAll')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftExploreFullScreen')).toBeInTheDocument();
  });

  it('collapses out of the way', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('running') });
    renderPanel();
    const accordion = screen.getByTestId('nightshiftScanMapAccordion');
    fireEvent.click(within(accordion).getAllByRole('button')[0]);
    expect(within(accordion).getAllByRole('button')[0]).toHaveAttribute('aria-expanded', 'false');
  });

  it('stays collapsed for the visit when the step is left and come back to', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('running') });
    const { unmount } = renderPanel();
    const first = screen.getByTestId('nightshiftScanMapAccordion');
    fireEvent.click(within(first).getAllByRole('button')[0]);
    unmount();
    renderPanel();
    const again = screen.getByTestId('nightshiftScanMapAccordion');
    expect(within(again).getAllByRole('button')[0]).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows each wiki type found as its own rail icon, never a generic wiki-entry one', () => {
    const scans = [scan('scan-gh', 'github', 'running', 1)];
    const feed = mergeFeed(emptyFeed(), {
      nodes: [
        node({ id: 'service:api', kind: 'service' }),
        node({ id: 'wiki:r1', kind: 'wiki_entry', name: 'Restart api', entity_type: 'runbook' }),
        node({ id: 'wiki:r2', kind: 'wiki_entry', name: 'Drain db', entity_type: 'runbook' }),
        node({ id: 'wiki:q1', kind: 'wiki_entry', name: 'Error rate', entity_type: 'query' }),
        node({ id: 'incident:i1', kind: 'incident', name: 'Outage', entity_type: 'postmortem' }),
      ],
      cursor: '1',
      has_more: false,
      scans,
      truncated: false,
    }).state;
    setFeed({ scanIds: ['scan-gh'], feed });
    renderPanel();
    expect(screen.getByTestId('nightshiftExploreKind-runbook')).toHaveAccessibleName(
      'Runbooks · 2'
    );
    expect(screen.getByTestId('nightshiftExploreKind-query')).toHaveAccessibleName('Queries · 1');
    expect(screen.getByTestId('nightshiftExploreKind-postmortem')).toHaveAccessibleName(
      'Incidents · 1'
    );
    expect(screen.queryByTestId('nightshiftExploreKind-topic')).not.toBeInTheDocument();
    // The title adds up what the rail shows.
    expect(screen.getByTestId('nightshiftExploreTitleChip')).toHaveTextContent('5 found');
  });
});
