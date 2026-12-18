/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { fireEvent, screen } from '@testing-library/react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import type { Connector, ConnectorSyncJob } from '@kbn/search-connectors';
import { SyncJobType, SyncStatus } from '@kbn/search-connectors';

import { StreamingSyncJobPanel } from './streaming_sync_job_panel';

const field = (value: unknown) => ({ label: 'Field', type: 'bool', value });

const connector = (values: Record<string, unknown>) =>
  ({
    configuration: Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, field(value)])
    ),
    id: 'connectorId',
    index_name: 'content-orders',
  }) as unknown as Connector;

const syncJob = (fields: Partial<ConnectorSyncJob> = {}) =>
  ({
    created_at: '2026-12-17T08:00:00Z',
    deleted_document_count: 3,
    error: null,
    id: 'connectorId-streaming',
    indexed_document_count: 42,
    job_type: SyncJobType.STREAMING,
    last_seen: '2026-12-17T09:00:00Z',
    metadata: {},
    started_at: '2026-12-17T08:00:05Z',
    status: SyncStatus.IN_PROGRESS,
    ...fields,
  }) as ConnectorSyncJob;

describe('StreamingSyncJobPanel', () => {
  it('renders nothing for a connector that does not stream', () => {
    renderWithKibanaRenderContext(
      <StreamingSyncJobPanel connector={connector({ streaming_enabled: false })} syncJob={null} />
    );

    expect(screen.queryByTestId('streamingSyncJobPanel')).not.toBeInTheDocument();
  });

  it('renders nothing for a connector without configuration', () => {
    renderWithKibanaRenderContext(
      <StreamingSyncJobPanel
        connector={{ id: 'connectorId', index_name: null } as unknown as Connector}
        syncJob={null}
      />
    );

    expect(screen.queryByTestId('streamingSyncJobPanel')).not.toBeInTheDocument();
  });

  it('says the job has not started when streaming is on and there is no job', () => {
    renderWithKibanaRenderContext(
      <StreamingSyncJobPanel connector={connector({ streaming_enabled: true })} syncJob={null} />
    );

    expect(screen.getByTestId('streamingSyncJobEmpty')).toHaveTextContent('Streaming is on.');
  });

  it('shows the status and counters of the job without optional values', () => {
    renderWithKibanaRenderContext(
      <StreamingSyncJobPanel
        connector={connector({ streaming_enabled: true })}
        syncJob={syncJob()}
      />
    );

    expect(screen.getByTestId('streamingSyncJobStatus')).toHaveTextContent('Sync in progress');
    const stats = screen.getByTestId('streamingSyncJobStats');
    expect(stats).toHaveTextContent('Docs upserted42');
    expect(stats).toHaveTextContent('Docs deleted3');
    expect(stats).not.toHaveTextContent('Lag');
    expect(stats).not.toHaveTextContent('Restarts');
    expect(screen.queryByTestId('streamingSyncJobHealth')).not.toBeInTheDocument();
    expect(screen.queryByTestId('streamingSyncJobError')).not.toBeInTheDocument();
    expect(screen.queryByTestId('streamingSyncJobStreams')).not.toBeInTheDocument();
  });

  it('shows health, lag, restarts, rejections, the error and the tables when present', () => {
    renderWithKibanaRenderContext(
      <StreamingSyncJobPanel
        connector={connector({ streaming_enabled: true })}
        syncJob={syncJob({
          dead_letter_document_count: 5,
          error: 'replication slot is gone',
          restart: { count: 2 },
          status: SyncStatus.ERROR,
          streams: { 'public.orders': { indexed_document_count: 40, status: 'streaming' } },
          sync_health: { lag_seconds: 12.4, rejected_document_count: 6, status: 'degraded' },
        })}
      />
    );

    expect(screen.getByTestId('streamingSyncJobHealth')).toHaveTextContent('degraded');
    const stats = screen.getByTestId('streamingSyncJobStats');
    expect(stats).toHaveTextContent('Lag12 seconds');
    expect(stats).toHaveTextContent('Restarts2');
    expect(stats).toHaveTextContent('Docs rejected6');
    expect(stats).toHaveTextContent('Dead letter docs5');
    expect(screen.getByTestId('streamingSyncJobError')).toHaveTextContent(
      'replication slot is gone'
    );
    expect(screen.getByTestId('streamingSyncJobStreams')).toHaveTextContent('public.orders');
  });

  it('reads the optional values from metadata', () => {
    renderWithKibanaRenderContext(
      <StreamingSyncJobPanel
        connector={connector({ streaming_enabled: true })}
        syncJob={syncJob({ job_type: SyncJobType.FULL, metadata: { lag_seconds: 1 } })}
      />
    );

    expect(screen.getByTestId('streamingSyncJobStats')).toHaveTextContent('Lag1 second');
  });

  it('links to the dead letter data stream when it is on', () => {
    const onViewDeadLetterDocuments = jest.fn();
    renderWithKibanaRenderContext(
      <StreamingSyncJobPanel
        connector={connector({ dead_letter_enabled: true, streaming_enabled: false })}
        onViewDeadLetterDocuments={onViewDeadLetterDocuments}
        syncJob={null}
      />
    );

    fireEvent.click(screen.getByTestId('streamingSyncJobViewDeadLetterButton'));

    expect(onViewDeadLetterDocuments).toHaveBeenCalledWith('content-orders-dlq');
    expect(screen.getByTestId('streamingSyncJobEmpty')).toHaveTextContent('Streaming is off.');
  });

  it('offers to stop a running streaming job, and not one that has ended', () => {
    const onStopStreaming = jest.fn();
    const { unmount } = renderWithKibanaRenderContext(
      <StreamingSyncJobPanel
        connector={connector({ streaming_enabled: true })}
        onStopStreaming={onStopStreaming}
        syncJob={syncJob()}
      />
    );

    fireEvent.click(screen.getByTestId('streamingSyncJobStopButton'));

    expect(onStopStreaming).toHaveBeenCalledWith('connectorId-streaming');

    unmount();
    renderWithKibanaRenderContext(
      <StreamingSyncJobPanel
        connector={connector({ streaming_enabled: false })}
        onStopStreaming={onStopStreaming}
        syncJob={syncJob({ status: SyncStatus.CANCELED })}
      />
    );

    expect(screen.queryByTestId('streamingSyncJobStopButton')).not.toBeInTheDocument();
  });
});
