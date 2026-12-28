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
import { RequestFlyout } from '.';

jest.mock('../../../hooks/use_time_range', () => ({
  useTimeRange: () => ({ start: '2024-01-01T00:00:00.000Z', end: '2024-01-01T01:00:00.000Z' }),
}));
jest.mock('../../../context/time_range_metadata/time_range_metadata_context', () => ({
  TimeRangeMetadataContextProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('./request_flyout_level');

const deps = {
  core: { uiSettings: {} } as unknown as CoreStart,
  share: {} as unknown as SharePublicStart,
};
const baseProps = {
  deps,
  environment: 'production' as const,
  rangeFrom: 'now-1h',
  rangeTo: 'now',
  onClose: jest.fn(),
};

describe('RequestFlyout', () => {
  it('shows the title of the connection and its content', () => {
    render(
      <RequestFlyout
        {...baseProps}
        connection={{
          sourceServiceName: 'frontend',
          sourceLabel: 'frontend',
          targetLabel: 'postgresql',
          dependencies: ['postgresql'],
        }}
      />
    );

    expect(screen.getByTestId('requestFlyoutLevel')).toHaveTextContent('frontend → postgresql');
    expect(screen.queryByTestId('requestFlyoutDirectionSwitch')).not.toBeInTheDocument();
  });

  it('shows the no metrics message for a connection without metrics', () => {
    render(
      <I18nProvider>
        <RequestFlyout
          {...baseProps}
          connection={{ sourceLabel: 'orders', targetLabel: 'orders-queue' }}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('requestFlyoutLevel')).toBeInTheDocument();
    expect(screen.getByTestId('requestFlyoutNoMetricsMessage')).toBeInTheDocument();
  });

  it('switches a bidirectional service edge to the other source and resources', () => {
    render(
      <I18nProvider>
        <RequestFlyout
          {...baseProps}
          connection={{
            sourceServiceName: 'checkout',
            sourceLabel: 'checkout',
            targetLabel: 'payments',
            targetServiceName: 'payments',
            dependencies: ['payments:3000'],
          }}
          reverseConnection={{
            sourceServiceName: 'payments',
            sourceLabel: 'payments',
            targetLabel: 'checkout',
            targetServiceName: 'checkout',
            dependencies: ['checkout:3000'],
          }}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('requestFlyoutTitle')).toHaveTextContent('checkout → payments');
    expect(screen.getByTestId('requestFlyoutQueriedConnection')).toHaveTextContent(
      'checkout:payments:3000'
    );

    const directionSwitch = screen.getByTestId('requestFlyoutDirectionSwitch');
    fireEvent.click(directionSwitch);

    expect(screen.getByTestId('requestFlyoutTitle')).toHaveTextContent('payments → checkout');
    expect(screen.getByTestId('requestFlyoutQueriedConnection')).toHaveTextContent(
      'payments:checkout:3000'
    );
    expect(screen.getByTestId('requestFlyoutDirectionSwitch')).toBeInTheDocument();
  });

  it('switches a service → queue edge to the queue direction and back', () => {
    render(
      <I18nProvider>
        <RequestFlyout
          {...baseProps}
          connection={{
            sourceServiceName: 'orders',
            sourceLabel: 'orders',
            targetLabel: 'kafka/orders',
            dependencyName: 'kafka/orders',
            dependencies: ['kafka/orders'],
          }}
          reverseConnection={{ sourceLabel: 'kafka/orders', targetLabel: 'orders' }}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByTestId('requestFlyoutDirectionSwitch'));

    expect(screen.getByTestId('requestFlyoutLevel')).toBeInTheDocument();
    expect(screen.getByTestId('requestFlyoutNoMetricsMessage')).toBeInTheDocument();
    expect(screen.queryByTestId('requestFlyoutQueriedConnection')).not.toBeInTheDocument();
    expect(screen.getByTestId('requestFlyoutDirectionSwitch')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('requestFlyoutDirectionSwitch'));

    expect(screen.getByTestId('requestFlyoutQueriedConnection')).toHaveTextContent(
      'orders:kafka/orders'
    );
  });

  it('opens a queue → service edge on the producer direction when that one has metrics', () => {
    render(
      <I18nProvider>
        <RequestFlyout
          {...baseProps}
          connection={{ sourceLabel: 'kafka/orders', targetLabel: 'orders' }}
          reverseConnection={{
            sourceServiceName: 'orders',
            sourceLabel: 'orders',
            targetLabel: 'kafka/orders',
            dependencyName: 'kafka/orders',
            dependencies: ['kafka/orders'],
          }}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('requestFlyoutTitle')).toHaveTextContent('orders → kafka/orders');
    expect(screen.getByTestId('requestFlyoutQueriedConnection')).toHaveTextContent(
      'orders:kafka/orders'
    );
    expect(screen.queryByTestId('requestFlyoutNoMetricsMessage')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('requestFlyoutDirectionSwitch'));

    expect(screen.getByTestId('requestFlyoutNoMetricsMessage')).toBeInTheDocument();
    expect(screen.queryByTestId('requestFlyoutQueriedConnection')).not.toBeInTheDocument();
  });

  it('changes the child flyout key when both directions share a title', () => {
    render(
      <I18nProvider>
        <RequestFlyout
          {...baseProps}
          connection={{
            sourceServiceName: 'orders',
            sourceLabel: 'orders',
            targetLabel: 'orders',
            dependencies: ['orders'],
          }}
          reverseConnection={{ sourceLabel: 'orders', targetLabel: 'orders' }}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('requestFlyoutTitle')).toHaveTextContent('orders → orders');
    expect(screen.getByTestId('requestFlyoutLevel')).toHaveAttribute(
      'data-child-flyout-key',
      'forward'
    );

    fireEvent.click(screen.getByTestId('requestFlyoutDirectionSwitch'));

    expect(screen.getByTestId('requestFlyoutTitle')).toHaveTextContent('orders → orders');
    expect(screen.getByTestId('requestFlyoutLevel')).toHaveAttribute(
      'data-child-flyout-key',
      'reverse'
    );
  });
});
