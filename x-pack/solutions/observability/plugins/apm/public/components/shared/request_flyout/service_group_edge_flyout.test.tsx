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
    RequestFlyoutLatencyMap: () =>
      react.createElement('div', { 'data-test-subj': 'requestFlyoutLatencyMap' }),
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
    }: {
      title: React.ReactNode;
      session: string;
      childSession: string;
    }) => {
      const context = useOptionalRequestFlyoutContext();
      return mockReact.createElement(
        'div',
        {
          'data-test-subj': 'requestFlyoutLevel',
          'data-session': session,
          'data-child-session': childSession,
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
        sourceData: serviceNode('checkout'),
        targetData: serviceNode('billing'),
      },
      {
        source: 'cart',
        target: 'ledger',
        sourceLabel: 'cart',
        targetLabel: 'ledger',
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

function statsResponse(
  stats: Array<{
    source: string;
    target: string;
    calls: number;
    throughput: number;
    failureRate: number | null;
  }>,
  { partial = false, totalConnections = stats.length } = {}
) {
  const calls = stats.reduce((sum, stat) => sum + stat.calls, 0);
  const known = stats.filter((stat) => stat.failureRate != null);
  const failed = known.reduce((sum, stat) => sum + stat.calls * (stat.failureRate ?? 0), 0);
  const knownCalls = known.reduce((sum, stat) => sum + stat.calls, 0);
  return {
    data: {
      partial,
      totalConnections,
      coveredConnections: stats.length,
      summary: {
        calls,
        sourceCount: new Set(stats.map((stat) => stat.source)).size,
        targetCount: new Set(stats.map((stat) => stat.target)).size,
        throughput: calls,
        failureRate: knownCalls > 0 ? failed / knownCalls : null,
      },
      stats,
    },
    status: FETCH_STATUS.SUCCESS,
  };
}

describe('ServiceGroupEdgeFlyout', () => {
  beforeEach(() => {
    mockUseRequestFlyoutFetcher.mockReturnValue({
      data: undefined,
      status: FETCH_STATUS.SUCCESS,
    });
  });

  it('shows the latency map for the calls behind the group when the flag is on', () => {
    renderFlyout(singleEdge, {
      ...deps,
      core: {
        uiSettings: { get: () => 'Browser' },
        featureFlags: { useBooleanValue: () => true },
      } as unknown as CoreStart,
    });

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
    mockUseRequestFlyoutFetcher.mockReturnValue(
      statsResponse([
        { source: 'checkout', target: 'billing', calls: 50, throughput: 2, failureRate: 0.5 },
        { source: 'cart', target: 'ledger', calls: 50, throughput: 10, failureRate: 0 },
      ])
    );
    renderFlyout(bidirectionalEdge);

    expect(screen.getByTestId('serviceGroupEdgeSummaryCalls')).toHaveTextContent('100');
    expect(screen.getByTestId('serviceGroupEdgeSummaryServices')).toHaveTextContent('2 → 2');

    const links = screen.getAllByTestId('serviceGroupEdgeConnection');
    expect(links.map((link) => link.textContent)).toEqual(['checkout → billing', 'cart → ledger']);
  });

  it('filters by service name and failing only without changing the summary', () => {
    mockUseRequestFlyoutFetcher.mockReturnValue(
      statsResponse([
        { source: 'checkout', target: 'billing', calls: 50, throughput: 2, failureRate: 0.5 },
        { source: 'cart', target: 'ledger', calls: 50, throughput: 10, failureRate: 0 },
      ])
    );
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

  it('says when the stats cover only some of the connections', () => {
    mockUseRequestFlyoutFetcher.mockReturnValue(
      statsResponse(
        [{ source: 'checkout', target: 'billing', calls: 20, throughput: 2, failureRate: 0.5 }],
        { partial: true, totalConnections: 2 }
      )
    );
    renderFlyout(bidirectionalEdge);

    expect(screen.getByTestId('serviceGroupEdgePartial')).toHaveTextContent(
      'Stats cover 1 of 2 connections.'
    );
    expect(screen.getAllByTestId('serviceGroupEdgeConnection')).toHaveLength(1);
  });

  it('pages the connection list', () => {
    const connections: ServiceGroupConnection[] = Array.from({ length: 11 }, (_, index) => ({
      source: `service-${index}`,
      target: 'downstream',
      sourceLabel: `service-${String(index).padStart(2, '0')}`,
      targetLabel: 'downstream',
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
    mockUseRequestFlyoutFetcher.mockReturnValue(
      statsResponse(
        connections.map((item, index) => ({
          source: item.source,
          target: item.target,
          calls: 11 - index,
          throughput: 11 - index,
          failureRate: 0,
        }))
      )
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
    mockUseRequestFlyoutFetcher.mockReturnValue(
      statsResponse([
        { source: 'checkout', target: 'deps', calls: 1, throughput: 1, failureRate: 0 },
      ])
    );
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
    mockUseRequestFlyoutFetcher.mockReturnValue(
      statsResponse(
        connections.map((item) => ({
          source: item.source,
          target: item.target,
          calls: 1,
          throughput: 1,
          failureRate: 0,
        }))
      )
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
