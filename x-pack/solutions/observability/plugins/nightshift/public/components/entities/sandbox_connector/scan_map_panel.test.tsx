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
import { emptyFeed, mergeFeed, type FeedState } from './scan_feed';
import { resetScanMapPanelState, ScanMapPanel } from './scan_map_panel';
import { useScanFeed, type ScanFeed } from './use_scan_feed';

jest.mock('./use_scan_feed', () => ({ useScanFeed: jest.fn() }));
const mockOpen = jest.fn();
jest.mock('../../../pages/ownership/ownership_flyouts', () => ({
  ObjectFlyoutProvider: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../pages/ownership/object_navigation', () => ({
  useOpenObject: () => mockOpen,
}));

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

let search = '';
let pathname = '';
const Probe = () => {
  const location = useLocation();
  search = location.search;
  pathname = location.pathname;
  return null;
};
const renderPanel = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <MemoryRouter initialEntries={['/onboarding']}>
          <ScanMapPanel />
          <Probe />
        </MemoryRouter>
      </I18nProvider>
    </EuiProvider>
  );

beforeEach(() => {
  jest.clearAllMocks();
  resetScanMapPanelState();
});

describe('ScanMapPanel', () => {
  it('is hidden until a scan runs or finishes in this visit', () => {
    setFeed({});
    renderPanel();
    expect(screen.queryByTestId('nightshiftScanMapPanel')).not.toBeInTheDocument();
  });

  it('shows one map for every source while they scan: legend, summary, nodes coloured by source', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('running') });
    renderPanel();
    expect(screen.getByTestId('nightshiftScanMapPanel')).toHaveTextContent("What we're finding");
    expect(screen.getByTestId('nightshiftScanMapLegend-github')).toHaveTextContent(
      'GitHub · scanning · 2 services'
    );
    expect(screen.getByTestId('nightshiftScanMapLegend-pagerduty')).toHaveTextContent(
      'PagerDuty · scanning · 1 team'
    );
    expect(screen.getByTestId('nightshiftScanMapSummary')).toHaveTextContent(
      '2 sources · 1 team (1 found in more than one) · 2 services · 1 need an owner · 2 still scanning'
    );
    for (const id of ['team:sre', 'service:api', 'service:db']) {
      expect(screen.getByTestId(`nightshiftKnowledgeMapNode-${id}`)).toBeInTheDocument();
    }
    // The team two sources found has a second ring; the others do not.
    expect(screen.getByTestId('nightshiftKnowledgeMapRing-team:sre')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeMapRing-service:api')).not.toBeInTheDocument();
    // Read-only: no full screen.
    expect(screen.queryByTestId('nightshiftKnowledgeMapFullScreen')).not.toBeInTheDocument();
  });

  it('pulses a node a second source just added', () => {
    setFeed({
      scanIds: ['scan-gh', 'scan-pd'],
      feed: feedOf('running'),
      pulsing: new Set(['team:sre']),
    });
    renderPanel();
    expect(screen.getByTestId('nightshiftKnowledgeMapPulse-team:sre')).toBeInTheDocument();
  });

  it('shows done sources and no "still scanning" once the scans end', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('done') });
    renderPanel();
    expect(screen.getByTestId('nightshiftScanMapLegend-github')).toHaveTextContent('GitHub · done');
    expect(screen.getByTestId('nightshiftScanMapSummary')).not.toHaveTextContent('still scanning');
  });

  it('headlines the scans real counts and notes the map size only when it is capped', () => {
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
    expect(screen.getByTestId('nightshiftScanMapLegend-pagerduty')).toHaveTextContent(
      'PagerDuty · scanning · 519 services'
    );
    expect(screen.getByTestId('nightshiftScanMapSummary')).toHaveTextContent(
      '1 source · 141 teams · 519 services · 40 need an owner · 1 still scanning'
    );
    expect(screen.getByTestId('nightshiftScanMapTruncated')).toHaveTextContent(
      'Showing the first 300 of 660 on the map'
    );
    unmount();
    setFeed({ scanIds: ['scan-pd'], feed: real(false) });
    renderPanel();
    expect(screen.queryByTestId('nightshiftScanMapTruncated')).not.toBeInTheDocument();
  });

  it('says so while nothing has been found yet', () => {
    setFeed({ scanIds: ['scan-gh'], feed: emptyFeed() });
    renderPanel();
    expect(screen.getByTestId('nightshiftScanMapEmpty')).toBeInTheDocument();
  });

  it('opens the flyout of the node you pick', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('running') });
    renderPanel();
    fireEvent.keyDown(screen.getByTestId('nightshiftKnowledgeMapNode-service:api'), {
      key: 'Enter',
    });
    expect(mockOpen).toHaveBeenCalledWith({ kind: 'service', id: 'api' });
    fireEvent.keyDown(screen.getByTestId('nightshiftKnowledgeMapNode-team:sre'), { key: 'Enter' });
    expect(mockOpen).toHaveBeenLastCalledWith({ kind: 'team', id: 'sre' });
  });

  it('opens the wiki filtered to these scans', () => {
    setFeed({ scanIds: ['scan-gh', 'scan-pd'], feed: feedOf('done') });
    renderPanel();
    fireEvent.click(screen.getByTestId('nightshiftScanMapSeeAll'));
    expect(pathname).toBe('/knowledge/wiki');
    expect(new URLSearchParams(search).get('learned_in')).toBe('scan-gh,scan-pd');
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
});
