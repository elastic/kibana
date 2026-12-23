/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { DestinationIndicesTable } from './destination_indices_table';

const mockTelemetryClient = { trackDestinationExistingOpened: jest.fn() };
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: { telemetryClient: mockTelemetryClient },
    dependencies: { start: { share: { url: { locators: { get: jest.fn() } } } } },
  }),
}));
const mockRouterLink = jest.fn((..._args: unknown[]) => '/app/streams/v2/unit/unit-1/map');
const mockRouterPush = jest.fn();
jest.mock('../../../hooks/use_streams_app_router', () => ({
  useStreamsAppRouter: () => ({ link: mockRouterLink, push: mockRouterPush }),
}));
jest.mock('../../../hooks/use_time_range', () => ({
  useTimeRange: () => ({ rangeFrom: 'now-15m', rangeTo: 'now' }),
}));
jest.mock('../../../hooks/use_unit_id', () => ({
  useUnitId: () => 'unit-1',
}));
const mockCanManage = jest.fn(() => true);
jest.mock('../../../hooks/use_streams_privileges', () => ({
  useStreamsPrivileges: () => ({ v2: { manage: mockCanManage() } }),
}));

const mapRoute = [
  '/v2/unit/{unitId}/{tab}',
  { path: { unitId: 'unit-1', tab: 'map' }, query: { rangeFrom: 'now-15m', rangeTo: 'now' } },
] as const;

const renderWithoutIndices = ({
  hasConnectedSource,
  showMapLink,
}: {
  hasConnectedSource: boolean;
  showMapLink?: boolean;
}) =>
  render(
    <I18nProvider>
      <DestinationIndicesTable
        destinationId="es-logs"
        indices={[]}
        indicesStatus="ready"
        onShowDestinationDetail={jest.fn()}
        onHideDestinationDetail={jest.fn()}
        hasConnectedSource={hasConnectedSource}
        showMapLink={showMapLink}
      />
    </I18nProvider>
  );

describe('DestinationIndicesTable with indices', () => {
  it('shows what the destination wrote to every index, regular ones too, and index stats only for data streams', () => {
    render(
      <I18nProvider>
        <DestinationIndicesTable
          destinationId="es-logs"
          indices={[
            { name: 'logs-regular', documents: 1234, ingestion_rate: 2, is_data_stream: false },
          ]}
          indicesStatus="ready"
          onShowDestinationDetail={jest.fn()}
          onHideDestinationDetail={jest.fn()}
          hasConnectedSource
        />
      </I18nProvider>
    );

    const row = screen.getByRole('row', { name: /logs-regular/ });
    expect(row).toHaveTextContent('1,234');
    expect(screen.getByTestId('streamsDestinationIndexIngestion')).toHaveTextContent('2.0 docs/s');
    expect(screen.getAllByTestId('streamsDestinationIndexDataStreamOnly').length).toBeGreaterThan(
      0
    );
  });

  it.each([
    ['a rate too small to show', 0.001, '<0.01 docs/s'],
    ['no writes per second', 0, '0 docs/s'],
    ['a rate below 1', 0.5, '0.50 docs/s'],
  ])('shows %s', (_description, ingestionRate, expected) => {
    render(
      <I18nProvider>
        <DestinationIndicesTable
          destinationId="es-logs"
          indices={[
            {
              name: 'logs-regular',
              documents: 3,
              ingestion_rate: ingestionRate,
              is_data_stream: false,
            },
          ]}
          indicesStatus="ready"
          onShowDestinationDetail={jest.fn()}
          onHideDestinationDetail={jest.fn()}
          hasConnectedSource
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('streamsDestinationIndexIngestion')).toHaveTextContent(expected);
  });

  it('keeps the rows while indices reload, and shows what they wrote as loading', () => {
    render(
      <I18nProvider>
        <DestinationIndicesTable
          destinationId="es-logs"
          indices={[
            { name: 'logs-regular', documents: 1234, ingestion_rate: 2, is_data_stream: false },
          ]}
          indicesStatus="loading"
          onShowDestinationDetail={jest.fn()}
          onHideDestinationDetail={jest.fn()}
          hasConnectedSource
        />
      </I18nProvider>
    );

    const row = screen.getByRole('row', { name: /logs-regular/ });
    expect(row).not.toHaveTextContent('1,234');
    expect(screen.queryByTestId('streamsDestinationIndexIngestion')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('streamsDestinationIndexWritesLoading')).toHaveLength(2);
  });
});

describe('DestinationIndicesTable index links', () => {
  const renderWithIndex = (onIndexClick?: jest.Mock) =>
    render(
      <I18nProvider>
        <DestinationIndicesTable
          destinationId="es-logs"
          indices={[
            {
              name: 'logs-app',
              documents: 3,
              ingestion_rate: 1,
              is_data_stream: true,
              lifecycle: { dsl: { data_retention: '7d' } },
              failure_store_enabled: false,
              privileges: { read_failure_store: true },
            },
          ]}
          indicesStatus="ready"
          onShowDestinationDetail={jest.fn()}
          onHideDestinationDetail={jest.fn()}
          hasConnectedSource
          onIndexClick={onIndexClick}
        />
      </I18nProvider>
    );

  beforeEach(() => {
    mockTelemetryClient.trackDestinationExistingOpened.mockReset();
    mockRouterPush.mockReset();
  });

  it('reports destination-existing-opened once when the index name is clicked, with onIndexClick', () => {
    const onIndexClick = jest.fn();
    renderWithIndex(onIndexClick);

    fireEvent.click(screen.getByTestId('streamsDestinationIndexLink'));

    expect(onIndexClick).toHaveBeenCalledWith('logs-app');
    expect(mockTelemetryClient.trackDestinationExistingOpened).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackDestinationExistingOpened).toHaveBeenCalledWith({
      target: 'index',
    });
  });

  it('reports destination-existing-opened once when the index name is clicked, without onIndexClick', () => {
    renderWithIndex();

    fireEvent.click(screen.getByTestId('streamsDestinationIndexLink'));

    expect(mockRouterPush).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackDestinationExistingOpened).toHaveBeenCalledTimes(1);
  });

  it('reports once when the data quality link is clicked', () => {
    renderWithIndex();

    fireEvent.click(screen.getByTestId('streamsDataQualityLink-logs-app'));

    expect(mockTelemetryClient.trackDestinationExistingOpened).toHaveBeenCalledTimes(1);
  });

  it('reports a click that opens the link in a new tab and leaves the navigation to the browser', () => {
    const onIndexClick = jest.fn();
    renderWithIndex(onIndexClick);

    const notPrevented = fireEvent.click(screen.getByTestId('streamsDestinationIndexLink'), {
      metaKey: true,
    });

    expect(notPrevented).toBe(true);
    expect(onIndexClick).not.toHaveBeenCalled();
    expect(mockTelemetryClient.trackDestinationExistingOpened).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackDestinationExistingOpened).toHaveBeenCalledWith({
      target: 'index',
    });
  });
});

describe('DestinationIndicesTable without indices', () => {
  beforeEach(() => {
    mockRouterLink.mockClear();
    mockRouterPush.mockClear();
    mockCanManage.mockReturnValue(true);
  });

  it('says nothing was written in the time range when a source is connected', () => {
    renderWithoutIndices({ hasConnectedSource: true, showMapLink: true });

    expect(screen.getByTestId('streamsDestinationIndicesEmpty')).toHaveTextContent(
      "This destination didn't write to any indices in the selected time range."
    );
    expect(screen.queryByTestId('streamsDestinationIndicesMapLink')).not.toBeInTheDocument();
  });

  it('says no sources are connected and links to the whole Map', () => {
    renderWithoutIndices({ hasConnectedSource: false, showMapLink: true });

    expect(screen.getByTestId('streamsDestinationIndicesEmpty')).toHaveTextContent(
      'No sources are connected to this destination yet. Connect one on the Map to start sending data.'
    );
    const link = screen.getByTestId('streamsDestinationIndicesMapLink');
    expect(link).toBe(screen.getByRole('link', { name: 'the Map' }));
    expect(link).toHaveAttribute('href', '/app/streams/v2/unit/unit-1/map');
    expect(mockRouterLink).toHaveBeenCalledWith(...mapRoute);
  });

  it('opens the Map in the app on a plain click', () => {
    renderWithoutIndices({ hasConnectedSource: false, showMapLink: true });

    const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'the Map' }));

    expect(notPrevented).toBe(false);
    expect(mockRouterPush).toHaveBeenCalledWith(...mapRoute);
  });

  it('says no sources are connected without a link when the Map link is off', () => {
    renderWithoutIndices({ hasConnectedSource: false });

    expect(screen.getByTestId('streamsDestinationIndicesEmpty')).toHaveTextContent(
      'No sources are connected to this destination yet. Connect one to start sending data.'
    );
    expect(screen.queryByTestId('streamsDestinationIndicesMapLink')).not.toBeInTheDocument();
  });

  it('does not ask read-only users to connect a source', () => {
    mockCanManage.mockReturnValue(false);
    renderWithoutIndices({ hasConnectedSource: false, showMapLink: true });

    expect(screen.getByTestId('streamsDestinationIndicesEmpty')).toHaveTextContent(
      /^No sources are connected to this destination yet\.$/
    );
    expect(screen.queryByTestId('streamsDestinationIndicesMapLink')).not.toBeInTheDocument();
  });
});
