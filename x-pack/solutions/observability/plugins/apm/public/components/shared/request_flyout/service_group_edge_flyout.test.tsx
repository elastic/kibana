/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import type { SharePublicStart } from '@kbn/share-plugin/public/plugin';
import { I18nProvider } from '@kbn/i18n-react';
import type { GroupEdgeConnectionStats } from '@kbn/apm-api-shared';
import type { ServiceGroupConnection, ServiceMapEdge } from '../../../../common/service_map';
import { FETCH_STATUS } from '../../../hooks/use_fetcher';
import { ServiceGroupEdgeFlyout } from './service_group_edge_flyout';

const mockUseRequestFlyoutFetcher = jest.fn();
jest.mock('./use_request_flyout_fetcher', () => ({
  useRequestFlyoutFetcher: (...args: unknown[]) => mockUseRequestFlyoutFetcher(...args),
}));

jest.mock('./latency_map', () => {
  const actual = jest.requireActual<typeof import('./latency_map')>('./latency_map');
  const react = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    // Stands in for the map: a click selects a region of it.
    RequestFlyoutLatencyMap: () => {
      const mapSelection = actual.useRequestFlyoutMapSelection();
      return react.createElement('button', {
        type: 'button',
        'data-test-subj': 'requestFlyoutLatencyMap',
        onClick: () =>
          mapSelection?.setSelection({
            from: '2024-01-01T00:10:00.000Z',
            to: '2024-01-01T00:40:00.000Z',
            minDuration: 1_000_000,
            maxDuration: 2_000_000,
          }),
      });
    },
  };
});

jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual<typeof import('@elastic/eui')>('@elastic/eui');
  const react = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    // The test-env flyout stub drops `flyoutMenuProps`, so render the direction switch here.
    EuiFlyout: react.forwardRef<HTMLDivElement, React.ComponentProps<typeof actual.EuiFlyout>>(
      (props, ref) => {
        const { children, flyoutMenuProps, ...rest } = props;
        const directionSwitch = flyoutMenuProps?.trailingActions?.[0];
        return react.createElement(
          actual.EuiFlyout,
          { ...rest, ref },
          directionSwitch
            ? react.createElement('button', {
                type: 'button',
                'data-test-subj': directionSwitch['data-test-subj'],
                onClick: directionSwitch.onClick,
              })
            : null,
          children
        );
      }
    ),
  };
});
jest.mock('../../../hooks/use_time_range', () => ({
  useTimeRange: () => ({ start: '2024-01-01T00:00:00.000Z', end: '2024-01-01T01:00:00.000Z' }),
}));
jest.mock('../../../context/time_range_metadata/time_range_metadata_context', () => ({
  TimeRangeMetadataContextProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('./request_flyout_level', () => {
  const mockReact = jest.requireActual<typeof import('react')>('react');
  const { useOptionalRequestFlyoutContext } = jest.requireActual<
    typeof import('./request_flyout_context')
  >('./request_flyout_context');
  return {
    RequestFlyoutLevel: ({
      title,
      session,
      childSession,
      inheritedSelection,
    }: {
      title: React.ReactNode;
      session: string;
      childSession: string;
      inheritedSelection?: { selection?: { from: string } };
    }) => {
      const context = useOptionalRequestFlyoutContext();
      return mockReact.createElement(
        'div',
        {
          'data-test-subj': 'requestFlyoutLevel',
          'data-session': session,
          'data-child-session': childSession,
          'data-inherited-from': inheritedSelection?.selection?.from ?? 'none',
          'data-base-start': context?.filters.start,
        },
        mockReact.createElement('span', { 'data-test-subj': 'requestFlyoutTitle' }, title),
        context
          ? mockReact.createElement(
              'span',
              { 'data-test-subj': 'requestFlyoutQueriedConnection' },
              context.connection.sourceServiceName
            )
          : null,
        context
          ? mockReact.createElement(
              'span',
              { 'data-test-subj': 'requestFlyoutQueriedDependencies' },
              context.connection.dependencies.join(',')
            )
          : null
      );
    },
  };
});

const deps = {
  core: {
    uiSettings: { get: () => 'Browser' },
    featureFlags: { useBooleanValue: () => false },
  } as unknown as CoreStart,
  share: {} as unknown as SharePublicStart,
};

const depsWithLatencyMap = {
  ...deps,
  core: {
    uiSettings: { get: () => 'Browser' },
    featureFlags: { useBooleanValue: () => true },
  } as unknown as CoreStart,
};

function serviceNode(name: string) {
  return {
    id: name,
    'service.name': name,
    'agent.name': 'nodejs',
    'service.environment': 'production',
  };
}

const bidirectionalEdge = {
  id: 'shop~finance',
  source: 'shop',
  target: 'finance',
  data: {
    isBidirectional: true,
    sourceLabel: 'shop',
    targetLabel: 'finance',
    serviceGroupConnections: [
      {
        source: 'checkout',
        target: 'billing',
        sourceLabel: 'checkout',
        targetLabel: 'billing',
        resources: ['billing:8080'],
        sourceData: serviceNode('checkout'),
        targetData: serviceNode('billing'),
      },
      {
        source: 'cart',
        target: 'ledger',
        sourceLabel: 'cart',
        targetLabel: 'ledger',
        resources: ['ledger:8080'],
        sourceData: serviceNode('cart'),
        targetData: serviceNode('ledger'),
      },
    ],
    reverse: {
      sourceLabel: 'finance',
      targetLabel: 'shop',
    },
  },
} as ServiceMapEdge;

const singleEdge = {
  id: 'shop~postgres',
  source: 'shop',
  target: 'postgres',
  data: {
    isBidirectional: false,
    sourceLabel: 'shop',
    targetLabel: 'postgres',
    serviceGroupConnections: [
      {
        source: 'checkout',
        target: 'postgres',
        sourceLabel: 'checkout',
        targetLabel: 'postgres',
        resources: ['postgres'],
        sourceData: serviceNode('checkout'),
        targetData: {
          id: 'postgres',
          'span.destination.service.resource': 'postgres',
          'span.type': 'db',
          'span.subtype': 'postgresql',
        },
      },
    ],
  },
} as ServiceMapEdge;

function renderFlyout(edge: ServiceMapEdge, flyoutDeps: typeof deps = deps) {
  const element = (nextEdge: ServiceMapEdge) => (
    <I18nProvider>
      <ServiceGroupEdgeFlyout
        edge={nextEdge}
        deps={flyoutDeps}
        environment="production"
        rangeFrom="now-1h"
        rangeTo="now"
        onClose={jest.fn()}
      />
    </I18nProvider>
  );
  const view = render(element(edge));
  return { ...view, rerender: (nextEdge: ServiceMapEdge) => view.rerender(element(nextEdge)) };
}

type Stat = Omit<GroupEdgeConnectionStats, 'index'>;

const IDLE = { data: undefined, status: FETCH_STATUS.SUCCESS };

/**
 * Answers the group edge request with `stats`, one per requested connection, null for one the
 * route left out. The other requests of the flyout stay without data.
 */
function mockStats(stats: Array<Stat | null>, { partial = false } = {}) {
  const covered = stats.flatMap((stat, index) => (stat ? [{ index, ...stat }] : []));
  const calls = covered.reduce((sum, stat) => sum + stat.calls, 0);
  const response = {
    partial,
    totalConnections: stats.length,
    coveredConnections: covered.length,
    summary: { calls, throughput: calls, failureRate: null },
    stats: covered,
  };
  // The fetcher keeps its result until the request changes.
  const results = new Map<unknown, unknown>();
  mockUseRequestFlyoutFetcher.mockImplementation((fetcher, [request]) => {
    if (results.has(request)) {
      return results.get(request);
    }
    let endpoint: string | undefined;
    const data = fetcher((requested: string) => {
      endpoint = requested;
      return { then: (onResponse: (value: unknown) => unknown) => onResponse(response) };
    });
    if (endpoint !== 'POST /internal/apm/service-map/group_edge') {
      return IDLE;
    }
    const result = { data, status: FETCH_STATUS.SUCCESS };
    results.set(request, result);
    return result;
  });
}

const connectionNames = () =>
  screen.getAllByTestId('serviceGroupEdgeConnection').map((link) => link.textContent);

const reverseWithConnection = {
  sourceLabel: 'finance',
  targetLabel: 'shop',
  serviceGroupConnections: [
    {
      source: 'billing',
      target: 'checkout',
      sourceLabel: 'billing',
      targetLabel: 'checkout',
      resources: ['checkout:8080'],
      sourceData: serviceNode('billing'),
      targetData: serviceNode('checkout'),
    },
  ],
};

describe('ServiceGroupEdgeFlyout', () => {
  beforeEach(() => {
    mockUseRequestFlyoutFetcher.mockReset();
    mockUseRequestFlyoutFetcher.mockReturnValue(IDLE);
  });

  it('shows the latency map for the calls behind the group when the flag is on', () => {
    renderFlyout(singleEdge, depsWithLatencyMap);

    expect(screen.getByTestId('latencyMapMetricsViewToggle')).toBeInTheDocument();
    expect(screen.getByTestId('requestFlyoutLatencyMap')).toBeInTheDocument();
  });

  it('titles the flyout with the group name and lists every pair, including one', () => {
    renderFlyout(singleEdge);

    expect(screen.getByTestId('serviceGroupEdgeFlyoutHeader')).toHaveTextContent('shop → postgres');
    expect(screen.getByRole('button', { name: 'checkout → postgres' })).toBeInTheDocument();
    expect(screen.queryByTestId('requestFlyoutDirectionSwitch')).not.toBeInTheDocument();
  });

  it('lists pairs alphabetically and opens the member flyout as the child of the group', () => {
    const { rerender } = renderFlyout(bidirectionalEdge);

    const links = screen.getAllByTestId('serviceGroupEdgeConnection');
    expect(links.map((link) => link.textContent)).toEqual(['cart → ledger', 'checkout → billing']);

    fireEvent.click(screen.getByRole('button', { name: 'cart → ledger' }));

    const level = screen.getByTestId('requestFlyoutLevel');
    expect(level).toHaveAttribute('data-session', 'inherit');
    expect(level).toHaveAttribute('data-child-session', 'start');
    expect(screen.getByTestId('requestFlyoutTitle')).toHaveTextContent('cart → ledger');
    expect(screen.getByTestId('requestFlyoutQueriedConnection')).toHaveTextContent('cart');

    rerender({
      ...bidirectionalEdge,
      data: {
        ...bidirectionalEdge.data,
        serviceGroupConnections: bidirectionalEdge.data?.serviceGroupConnections?.filter(
          (connection) => connection.source !== 'cart'
        ),
      },
    } as ServiceMapEdge);

    expect(screen.queryByTestId('requestFlyoutLevel')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'cart → ledger' })).not.toBeInTheDocument();
  });

  it('queries the refreshed resources of an open pair', () => {
    const withCart = (cart: Partial<ServiceGroupConnection>): ServiceMapEdge =>
      ({
        ...bidirectionalEdge,
        data: {
          ...bidirectionalEdge.data,
          serviceGroupConnections: bidirectionalEdge.data?.serviceGroupConnections?.map(
            (connection) => (connection.source === 'cart' ? { ...connection, ...cart } : connection)
          ),
        },
      }) as ServiceMapEdge;

    const { rerender } = renderFlyout(withCart({ resources: ['ledger-a'] }));

    fireEvent.click(screen.getByRole('button', { name: 'cart → ledger' }));

    expect(screen.getByTestId('requestFlyoutQueriedDependencies')).toHaveTextContent('ledger-a');

    rerender(withCart({ resources: ['ledger-b'] }));

    expect(screen.getByTestId('requestFlyoutQueriedDependencies')).toHaveTextContent('ledger-b');

    rerender(
      withCart({
        resources: undefined,
        isGrouped: true,
        groupedConnections: [
          {
            id: 'payments-a',
            label: 'payments-a',
            'span.destination.service.resource': 'payments-a',
          },
          {
            id: 'payments-b',
            label: 'payments-b',
            'span.destination.service.resource': 'payments-b',
          },
        ],
      })
    );

    expect(screen.getByTestId('requestFlyoutQueriedDependencies')).toHaveTextContent(
      'payments-a,payments-b'
    );
  });

  it('opens on the reverse direction when only that direction lists connections', () => {
    renderFlyout({
      ...bidirectionalEdge,
      data: {
        ...bidirectionalEdge.data,
        serviceGroupConnections: undefined,
        reverse: {
          sourceLabel: 'finance',
          targetLabel: 'shop',
          serviceGroupConnections: bidirectionalEdge.data?.serviceGroupConnections,
        },
      },
    } as ServiceMapEdge);

    expect(screen.getByTestId('serviceGroupEdgeFlyoutHeader')).toHaveTextContent('finance → shop');
    expect(screen.getByRole('button', { name: 'cart → ledger' })).toBeInTheDocument();
    expect(screen.queryByTestId('requestFlyoutNoMetricsMessage')).not.toBeInTheDocument();
  });

  it('switches a bidirectional edge to the no-metrics direction and back', () => {
    renderFlyout(bidirectionalEdge);

    fireEvent.click(screen.getByTestId('requestFlyoutDirectionSwitch'));

    expect(screen.getByTestId('serviceGroupEdgeFlyoutHeader')).toHaveTextContent('finance → shop');
    expect(screen.getByTestId('requestFlyoutNoMetricsMessage')).toBeInTheDocument();
    expect(screen.queryByTestId('serviceGroupEdgeConnection')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('requestFlyoutDirectionSwitch'));

    expect(screen.getByRole('button', { name: 'cart → ledger' })).toBeInTheDocument();
    expect(screen.queryByTestId('requestFlyoutNoMetricsMessage')).not.toBeInTheDocument();
  });

  it('shows the summary and sorts failing connections ahead of busier ones', () => {
    mockStats([
      { calls: 50, throughput: 2, failureRate: 0.5 },
      { calls: 50, throughput: 10, failureRate: 0 },
    ]);
    renderFlyout(bidirectionalEdge);

    expect(screen.getByTestId('serviceGroupEdgeSummaryCalls')).toHaveTextContent('100');
    expect(screen.getByTestId('serviceGroupEdgeSummaryServices')).toHaveTextContent('2 → 2');

    const links = screen.getAllByTestId('serviceGroupEdgeConnection');
    expect(links.map((link) => link.textContent)).toEqual(['checkout → billing', 'cart → ledger']);
  });

  it('filters by service name and failing only without changing the summary', () => {
    mockStats([
      { calls: 50, throughput: 2, failureRate: 0.5 },
      { calls: 50, throughput: 10, failureRate: 0 },
    ]);
    renderFlyout(bidirectionalEdge);

    fireEvent.change(screen.getByTestId('serviceGroupEdgeSearch'), { target: { value: 'cart' } });
    expect(
      screen.getAllByTestId('serviceGroupEdgeConnection').map((link) => link.textContent)
    ).toEqual(['cart → ledger']);

    fireEvent.change(screen.getByTestId('serviceGroupEdgeSearch'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('requestFlyoutFailingOnly'));
    expect(
      screen.getAllByTestId('serviceGroupEdgeConnection').map((link) => link.textContent)
    ).toEqual(['checkout → billing']);
    expect(screen.getByTestId('serviceGroupEdgeSummaryCalls')).toHaveTextContent('100');
    expect(screen.getByTestId('serviceGroupEdgeSummaryServices')).toHaveTextContent('2 → 2');
  });

  it('keeps the connections the stats do not cover, as unknown', () => {
    mockStats([{ calls: 20, throughput: 2, failureRate: 0.5 }, null], { partial: true });
    renderFlyout(bidirectionalEdge);

    expect(screen.getByTestId('serviceGroupEdgePartial')).toHaveTextContent(
      'Stats cover 1 of 2 connections.'
    );
    expect(screen.getByTestId('serviceGroupEdgeSummaryServices')).toHaveTextContent('1 → 1');
    expect(connectionNames()).toEqual(['checkout → billing', 'cart → ledger']);
    const uncovered = screen.getByRole('row', { name: /cart → ledger/ });
    expect(within(uncovered).getAllByText('N/A')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'cart → ledger' }));

    expect(screen.getByTestId('requestFlyoutTitle')).toHaveTextContent('cart → ledger');
  });

  it('says so when no connection can be measured', () => {
    const withoutResources = bidirectionalEdge.data?.serviceGroupConnections?.map((connection) => ({
      ...connection,
      resources: undefined,
    }));
    mockUseRequestFlyoutFetcher.mockReturnValue({
      data: undefined,
      status: FETCH_STATUS.NOT_INITIATED,
    });
    renderFlyout({
      ...bidirectionalEdge,
      data: { ...bidirectionalEdge.data, serviceGroupConnections: withoutResources },
    } as ServiceMapEdge);

    expect(screen.getByTestId('serviceGroupEdgePartial')).toHaveTextContent(
      'Stats cover 0 of 2 connections.'
    );
    expect(screen.queryByTestId('serviceGroupEdgeSummary')).not.toBeInTheDocument();
    expect(connectionNames()).toHaveLength(2);
  });

  it('keeps the connections and opens them when their stats fail to load', () => {
    mockUseRequestFlyoutFetcher.mockReturnValue({
      data: undefined,
      status: FETCH_STATUS.FAILURE,
    });
    renderFlyout(bidirectionalEdge);

    expect(screen.getByTestId('serviceGroupEdgeStatsError')).toBeInTheDocument();
    expect(screen.queryByTestId('serviceGroupEdgePartial')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'cart → ledger' }));

    expect(screen.getByTestId('requestFlyoutTitle')).toHaveTextContent('cart → ledger');
  });

  it('does not put the stats of one direction on the other', () => {
    mockStats([
      { calls: 50, throughput: 2, failureRate: 0.5 },
      { calls: 50, throughput: 10, failureRate: 0 },
    ]);
    const answer = mockUseRequestFlyoutFetcher.getMockImplementation();
    // `useFetcher` still has the previous result while the next request has not started.
    let first: unknown;
    mockUseRequestFlyoutFetcher.mockImplementation((fetcher, fetcherDeps) => {
      const result = answer?.(fetcher, fetcherDeps);
      if (result === IDLE) {
        return IDLE;
      }
      first ??= result;
      return first;
    });
    renderFlyout({
      ...bidirectionalEdge,
      data: { ...bidirectionalEdge.data, reverse: reverseWithConnection },
    } as ServiceMapEdge);
    expect(screen.getByTestId('serviceGroupEdgeSummary')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('requestFlyoutDirectionSwitch'));

    expect(connectionNames()).toEqual(['billing → checkout']);
    expect(screen.queryByTestId('serviceGroupEdgeSummary')).not.toBeInTheDocument();
    expect(screen.getAllByText('N/A').length).toBeGreaterThanOrEqual(2);
  });

  it('opens a connection with the latency map selection of the group', () => {
    renderFlyout(bidirectionalEdge, depsWithLatencyMap);
    expect(screen.queryByTestId('serviceGroupEdgeSelectionNote')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('requestFlyoutLatencyMap'));
    expect(screen.getByTestId('serviceGroupEdgeSelectionNote')).toHaveTextContent(
      'Open a connection to see its selected calls.'
    );

    fireEvent.click(screen.getByRole('button', { name: 'cart → ledger' }));
    const level = screen.getByTestId('requestFlyoutLevel');
    expect(level).toHaveAttribute('data-inherited-from', '2024-01-01T00:10:00.000Z');
    // The full range stays the base, so the map of the connection can show and clear the region.
    expect(level).toHaveAttribute('data-base-start', '2024-01-01T00:00:00.000Z');

    fireEvent.click(screen.getByRole('button', { name: 'Key metrics' }));
    expect(screen.getByTestId('requestFlyoutLevel')).toHaveAttribute('data-inherited-from', 'none');
    expect(screen.queryByTestId('serviceGroupEdgeSelectionNote')).not.toBeInTheDocument();
  });

  it('drops the latency map selection when the direction changes', () => {
    renderFlyout(
      {
        ...bidirectionalEdge,
        data: { ...bidirectionalEdge.data, reverse: reverseWithConnection },
      } as ServiceMapEdge,
      depsWithLatencyMap
    );
    fireEvent.click(screen.getByTestId('requestFlyoutLatencyMap'));

    fireEvent.click(screen.getByTestId('requestFlyoutDirectionSwitch'));

    expect(screen.queryByTestId('serviceGroupEdgeSelectionNote')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'billing → checkout' }));
    expect(screen.getByTestId('requestFlyoutLevel')).toHaveAttribute('data-inherited-from', 'none');
  });

  it('does not narrow a connection to several resources, which has no map to clear it', () => {
    renderFlyout(
      {
        ...singleEdge,
        data: {
          ...singleEdge.data,
          serviceGroupConnections: singleEdge.data?.serviceGroupConnections?.map((connection) => ({
            ...connection,
            isGrouped: true,
            groupedConnections: [
              { id: 'a', label: 'a', 'span.destination.service.resource': 'a' },
              { id: 'b', label: 'b', 'span.destination.service.resource': 'b' },
            ],
          })),
        },
      } as ServiceMapEdge,
      depsWithLatencyMap
    );

    fireEvent.click(screen.getByTestId('requestFlyoutLatencyMap'));
    expect(screen.getByTestId('serviceGroupEdgeSelectionNote')).not.toHaveTextContent(
      'Open a connection'
    );
    fireEvent.click(screen.getByRole('button', { name: 'checkout → postgres' }));

    expect(screen.getByTestId('requestFlyoutLevel')).toHaveAttribute('data-inherited-from', 'none');
  });

  it('pages the connection list', () => {
    const connections: ServiceGroupConnection[] = Array.from({ length: 11 }, (_, index) => ({
      source: `service-${index}`,
      target: 'downstream',
      sourceLabel: `service-${String(index).padStart(2, '0')}`,
      targetLabel: 'downstream',
      resources: ['downstream:8080'],
      sourceData: {
        id: `service-${index}`,
        'service.name': `service-${index}`,
        'agent.name': 'nodejs',
        'service.environment': 'production',
      },
      targetData: {
        id: 'downstream',
        'service.name': 'downstream',
        'agent.name': 'java',
        'service.environment': 'production',
      },
    }));
    mockStats(
      connections.map((_, index) => ({
        calls: 11 - index,
        throughput: 11 - index,
        failureRate: 0,
      }))
    );
    renderFlyout({
      id: 'group~downstream',
      source: 'group',
      target: 'downstream',
      data: {
        isBidirectional: false,
        sourceLabel: 'group',
        targetLabel: 'downstream',
        serviceGroupConnections: connections,
      },
    } as ServiceMapEdge);

    const table = screen.getByTestId('serviceGroupEdgeTable');
    expect(within(table).getAllByTestId('serviceGroupEdgeConnection')).toHaveLength(10);
    expect(within(table).queryByText('service-10 → downstream')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pagination-button-next'));

    expect(within(table).getByText('service-10 → downstream')).toBeInTheDocument();
    expect(within(table).getAllByTestId('serviceGroupEdgeConnection')).toHaveLength(1);
  });

  it('warns when the key metric charts are capped', () => {
    const resources = Array.from({ length: 101 }, (_, index) => `resource-${index}`);
    mockStats([{ calls: 1, throughput: 1, failureRate: 0 }]);
    renderFlyout({
      id: 'checkout~deps',
      source: 'checkout',
      target: 'deps',
      data: {
        isBidirectional: false,
        sourceLabel: 'checkout',
        targetLabel: 'deps',
        serviceGroupConnections: [
          {
            source: 'checkout',
            target: 'deps',
            sourceLabel: 'checkout',
            targetLabel: 'deps',
            resources,
            sourceData: serviceNode('checkout'),
          },
        ],
      },
    } as ServiceMapEdge);

    expect(screen.getByTestId('serviceGroupEdgePartial')).toHaveTextContent(
      'Some calls behind these connections are not included in the totals.'
    );
    expect(screen.getByTestId('serviceGroupEdgePartial')).toHaveTextContent(
      'Key metrics charts include at most the first 100 services and 100 resources.'
    );
  });

  it('warns about the chart cap without saying the totals are incomplete', () => {
    const connections: ServiceGroupConnection[] = ['checkout', 'cart'].map((name) => ({
      source: name,
      target: 'deps',
      sourceLabel: name,
      targetLabel: 'deps',
      resources: Array.from({ length: 60 }, (_, index) => `${name}-resource-${index}`),
      sourceData: serviceNode(name),
    }));
    mockStats(
      connections.map(() => ({
        calls: 1,
        throughput: 1,
        failureRate: 0,
      }))
    );
    renderFlyout({
      id: 'group~deps',
      source: 'group',
      target: 'deps',
      data: {
        isBidirectional: false,
        sourceLabel: 'group',
        targetLabel: 'deps',
        serviceGroupConnections: connections,
      },
    } as ServiceMapEdge);

    const banner = screen.getByTestId('serviceGroupEdgePartial');
    expect(banner).toHaveTextContent(
      'Key metrics charts include at most the first 100 services and 100 resources.'
    );
    expect(banner).not.toHaveTextContent(
      'Some calls behind these connections are not included in the totals.'
    );
    expect(banner).not.toHaveTextContent('Stats cover');
  });
});
