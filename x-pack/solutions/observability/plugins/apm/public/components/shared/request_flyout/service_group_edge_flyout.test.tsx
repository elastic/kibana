/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import type { SharePublicStart } from '@kbn/share-plugin/public/plugin';
import { I18nProvider } from '@kbn/i18n-react';
import type { ServiceGroupConnection, ServiceMapEdge } from '../../../../common/service_map';
import { ServiceGroupEdgeFlyout } from './service_group_edge_flyout';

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
  core: { uiSettings: {} } as unknown as CoreStart,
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

function renderFlyout(edge: ServiceMapEdge) {
  const element = (nextEdge: ServiceMapEdge) => (
    <I18nProvider>
      <ServiceGroupEdgeFlyout
        edge={nextEdge}
        deps={deps}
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

describe('ServiceGroupEdgeFlyout', () => {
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
    expect(screen.getByTestId('serviceGroupEdgeFlyout')).toBeInTheDocument();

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

    expect(screen.getByTestId('requestFlyoutLevel')).toBeInTheDocument();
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
});
