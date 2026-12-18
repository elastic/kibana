/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { ConnectorConfiguration, ConnectorSyncJob } from '@kbn/search-connectors';

import { ConnectorStreamsTable } from './connector_streams';

const ORDERS = 'table:public.orders';
const AUDIT = 'table:public.audit';

const CATALOG = {
  discovered_at: '2026-12-17T10:00:00+00:00',
  error: null,
  streams: [
    {
      default_cursor_field: 'updated_at',
      fields: [
        { name: 'id', type: 'bigint' },
        { name: 'updated_at', type: 'timestamp' },
      ],
      name: ORDERS,
      primary_key: ['id'],
      supported_sync_modes: ['full', 'incremental', 'streaming'],
    },
    {
      fields: [{ name: 'id', type: 'integer' }],
      name: AUDIT,
      primary_key: ['id'],
      streaming_unavailable_reason: 'The replica identity does not contain the primary key',
      supported_sync_modes: ['full'],
    },
  ],
  truncated: false,
};

const configuration = (values: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries({ discovered_streams: JSON.stringify(CATALOG), ...values }).map(
      ([key, value]) => [key, { label: key, type: 'str', value }]
    )
  ) as unknown as ConnectorConfiguration;

describe('ConnectorStreamsTable', () => {
  const saveConfiguration = jest.fn();
  let time = Date.parse('2026-12-17T11:00:00.000Z');
  const now = () => time;

  const renderTable = (
    values: Record<string, unknown> = {},
    streamingSyncJob: ConnectorSyncJob | null = null
  ) =>
    render(
      <ConnectorStreamsTable
        configuration={configuration(values)}
        isSaving={false}
        now={now}
        saveConfiguration={saveConfiguration}
        streamingSyncJob={streamingSyncJob}
      />,
      { wrapper: I18nProvider }
    );

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    time = Date.parse('2026-12-17T11:00:00.000Z');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('lists the discovered streams and says that the Tables setting applies', () => {
    renderTable({ stream_selection: '', streaming_enabled: true });

    expect(screen.getByTestId('connectorStreamsTable')).toHaveTextContent('public.orders');
    expect(screen.getByTestId('connectorStreamsTable')).toHaveTextContent('public.audit');
    expect(screen.getByTestId('connectorStreamsTable')).not.toHaveTextContent('table:');
    expect(screen.getByTestId('connectorStreamsNoSelection')).toHaveTextContent(
      'their changes are streamed'
    );
    expect(screen.getByTestId(`connectorStreamSelected-${ORDERS}`)).not.toBeChecked();
    expect(screen.getByTestId('connectorStreamsSaveButton')).toBeDisabled();
  });

  it('offers only the sync modes a stream supports and says why it cannot stream', () => {
    renderTable();

    const modes = (name: string) =>
      Array.from(
        (screen.getByTestId(`connectorStreamSyncMode-${name}`) as HTMLSelectElement).options
      ).map((option) => option.value);

    expect(modes(ORDERS)).toEqual(['full', 'incremental', 'streaming']);
    expect(modes(AUDIT)).toEqual(['full']);
    expect(screen.getByTestId(`connectorStreamCannotStream-${AUDIT}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`connectorStreamCannotStream-${ORDERS}`)).not.toBeInTheDocument();
  });

  it('saves the selection as the value of stream_selection after a confirmation', () => {
    renderTable();

    fireEvent.click(screen.getByTestId(`connectorStreamSelected-${ORDERS}`));
    fireEvent.change(screen.getByTestId(`connectorStreamSyncMode-${ORDERS}`), {
      target: { value: 'streaming' },
    });

    expect(screen.getByTestId('connectorStreamsStreamingNote')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('connectorStreamsSaveButton'));

    expect(saveConfiguration).not.toHaveBeenCalled();
    expect(screen.getByTestId('connectorStreamsConfirmModal')).toHaveTextContent(
      'Documents of 1 table that is not selected will be removed from the index at the next full sync: public.audit'
    );

    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    expect(saveConfiguration).toHaveBeenCalledWith({
      stream_selection:
        '[{"name":"table:public.orders","sync_mode":"streaming","cursor_field":null}]',
    });
  });

  it('saves without a confirmation when no stream is removed', () => {
    renderTable({
      stream_selection: JSON.stringify([{ cursor_field: null, name: ORDERS, sync_mode: 'full' }]),
    });

    fireEvent.click(screen.getByTestId(`connectorStreamSelected-${AUDIT}`));
    fireEvent.click(screen.getByTestId('connectorStreamsSaveButton'));

    expect(screen.queryByTestId('connectorStreamsConfirmModal')).not.toBeInTheDocument();
    expect(saveConfiguration).toHaveBeenCalledWith({
      stream_selection:
        '[{"name":"table:public.orders","sync_mode":"full","cursor_field":null},{"name":"table:public.audit","sync_mode":"full","cursor_field":null}]',
    });
  });

  it('shows the saved selection, and confirms before it saves a selection of nothing', () => {
    renderTable({
      stream_selection: JSON.stringify([
        { cursor_field: 'updated_at', name: ORDERS, sync_mode: 'incremental' },
      ]),
    });

    expect(screen.getByTestId(`connectorStreamSelected-${ORDERS}`)).toBeChecked();
    expect(screen.getByTestId(`connectorStreamSyncMode-${ORDERS}`)).toHaveValue('incremental');
    expect(screen.getByTestId(`connectorStreamCursorField-${ORDERS}`)).toHaveValue('updated_at');
    expect(screen.queryByTestId('connectorStreamsNoSelection')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`connectorStreamSelected-${ORDERS}`));
    fireEvent.click(screen.getByTestId('connectorStreamsSaveButton'));
    fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

    expect(saveConfiguration).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('connectorStreamsSaveButton'));
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    expect(saveConfiguration).toHaveBeenCalledWith({ stream_selection: '[]' });
  });

  it('goes back to the Tables setting by saving an empty value', () => {
    renderTable({
      stream_selection: JSON.stringify([{ cursor_field: null, name: ORDERS, sync_mode: 'full' }]),
    });

    fireEvent.click(screen.getByTestId('connectorStreamsClearSelectionButton'));

    expect(saveConfiguration).toHaveBeenCalledWith({ stream_selection: '' });
  });

  it('has nothing to save or reset without a selection', () => {
    renderTable({ stream_selection: '' });

    expect(screen.getByTestId('connectorStreamsSaveButton')).toBeDisabled();
    expect(screen.queryByTestId('connectorStreamsClearSelectionButton')).not.toBeInTheDocument();
  });

  it('does not save incremental syncs without a cursor column', () => {
    renderTable({
      discovered_streams: JSON.stringify({
        streams: [{ fields: [{ name: 'n' }], name: 'a', supported_sync_modes: ['incremental'] }],
      }),
    });

    fireEvent.click(screen.getByTestId('connectorStreamSelected-a'));

    expect(screen.getByTestId('connectorStreamsSaveButton')).toBeDisabled();

    fireEvent.change(screen.getByTestId('connectorStreamCursorField-a'), {
      target: { value: 'n' },
    });
    fireEvent.click(screen.getByTestId('connectorStreamsSaveButton'));

    expect(saveConfiguration).toHaveBeenCalledWith({
      stream_selection: '[{"name":"a","sync_mode":"incremental","cursor_field":"n"}]',
    });
  });

  it('warns about a stream the last discovery did not return', () => {
    renderTable({
      discovered_streams: JSON.stringify({
        streams: [
          {
            name: ORDERS,
            unreadable: { last_seen_at: 'x', missed_discoveries: 1, reason: 'It was removed' },
          },
        ],
        truncated: true,
      }),
    });

    expect(screen.getByTestId(`connectorStreamUnreadable-${ORDERS}`)).toBeInTheDocument();
    expect(screen.getByTestId('connectorStreamsTruncated')).toBeInTheDocument();
  });

  it('shows an error for a catalog that is no JSON, and does not crash', () => {
    renderTable({ discovered_streams: '{"streams": [' });

    expect(screen.getByTestId('connectorStreamsInvalid')).toBeInTheDocument();
    expect(screen.getByTestId('connectorStreamsTable')).toHaveTextContent('found no streams');
  });

  it('waits for the connector when it has not reported streams yet', () => {
    renderTable({ discovered_streams: '' });

    expect(screen.getByTestId('connectorStreamsTable')).toHaveTextContent(
      'Waiting for the connector to report its streams.'
    );
  });

  it('shows the error of the last discovery and the per-stream status of the streaming job', () => {
    renderTable(
      { discovered_streams: JSON.stringify({ ...CATALOG, error: 'permission denied' }) },
      { streams: { [ORDERS]: { status: 'streaming' } } } as unknown as ConnectorSyncJob
    );

    expect(screen.getByTestId('connectorStreamsError')).toHaveTextContent('permission denied');
    expect(screen.getByTestId('connectorStreamsTable')).toHaveTextContent('streaming');
  });

  it('requests a discovery, waits for a newer catalog and gives up after a minute', () => {
    const { rerender } = renderTable();

    fireEvent.click(screen.getByTestId('connectorStreamsRefreshButton'));

    expect(saveConfiguration).toHaveBeenCalledWith({
      discovery_requested_at: '2026-12-17T11:00:00.000Z',
    });
    expect(screen.getByTestId('connectorStreamsRefreshing')).toBeInTheDocument();
    expect(screen.getByTestId('connectorStreamsRefreshButton')).toBeDisabled();

    time += 61_000;
    act(() => {
      jest.advanceTimersByTime(1000);
    });

    expect(screen.queryByTestId('connectorStreamsRefreshing')).not.toBeInTheDocument();
    expect(screen.getByTestId('connectorStreamsRefreshTimedOut')).toBeInTheDocument();
    expect(screen.getByTestId('connectorStreamsRefreshButton')).toBeEnabled();

    rerender(
      <ConnectorStreamsTable
        configuration={configuration({
          discovered_streams: JSON.stringify({
            ...CATALOG,
            discovered_at: '2026-12-17T11:01:05+00:00',
          }),
          discovery_requested_at: '2026-12-17T11:00:00.000Z',
        })}
        isSaving={false}
        now={now}
        saveConfiguration={saveConfiguration}
        streamingSyncJob={null}
      />
    );

    expect(screen.queryByTestId('connectorStreamsRefreshTimedOut')).not.toBeInTheDocument();
    expect(screen.queryByTestId('connectorStreamsRefreshing')).not.toBeInTheDocument();
  });

  it('keeps waiting after a reload while the saved request is newer than the catalog', () => {
    time = Date.parse('2026-12-17T10:30:10.000Z');
    renderTable({ discovery_requested_at: '2026-12-17T10:30:00.000Z' });

    expect(screen.getByTestId('connectorStreamsRefreshing')).toBeInTheDocument();
  });
});
