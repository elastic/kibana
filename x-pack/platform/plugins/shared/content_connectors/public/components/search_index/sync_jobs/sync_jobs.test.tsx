/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Provider, resetContext } from 'kea';

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import type { Connector, ConnectorSyncJob } from '@kbn/search-connectors';
import { SyncJobType, SyncStatus, TriggerMethod } from '@kbn/search-connectors';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';

import { SyncJobs } from './sync_jobs';

const mockHttp = httpServiceMock.createSetupContract();

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  ...jest.requireActual('@kbn/kibana-react-plugin/public'),
  useKibana: () => ({ services: { http: mockHttp } }),
}));

jest.mock('../../shared/flash_messages', () => ({
  ...jest.requireActual('../../shared/flash_messages'),
  clearFlashMessages: jest.fn(),
  flashAPIErrors: jest.fn(),
  flashSuccessToast: jest.fn(),
}));

const connector = { id: 'connector-id', index_name: 'index-name' } as Connector;

const createSyncJob = (id: string, jobType: SyncJobType): ConnectorSyncJob => ({
  cancelation_requested_at: null,
  canceled_at: null,
  completed_at: null,
  connector: {
    configuration: {},
    filtering: null,
    id: connector.id,
    index_name: 'index-name',
    language: null,
    pipeline: null,
    service_type: '',
  },
  created_at: '2022-09-05T14:59:39.816+00:00',
  deleted_document_count: 0,
  error: null,
  id,
  indexed_document_count: 0,
  indexed_document_volume: 0,
  job_type: jobType,
  last_seen: '2022-09-05T15:59:39.816+00:00',
  metadata: {},
  started_at: '2022-09-05T14:59:39.816+00:00',
  status: SyncStatus.IN_PROGRESS,
  total_document_count: null,
  trigger_method: TriggerMethod.ON_DEMAND,
  worker_hostname: 'hostname',
});

const mockSyncJobs = (syncJob: ConnectorSyncJob) => {
  mockHttp.get.mockResolvedValue({
    _meta: { page: { from: 0, has_more_hits_than_total: false, size: 10, total: 1 } },
    data: [syncJob],
  });
};

const renderSyncJobs = (syncJobsConnector: Connector) =>
  renderWithKibanaRenderContext(
    <Provider>
      <SyncJobs connector={syncJobsConnector} />
    </Provider>
  );

const confirmCancel = async () => {
  fireEvent.click(await screen.findByLabelText('Cancel this sync job'));
  fireEvent.click(await screen.findByTestId('confirmModalConfirmButton'));
};

describe('SyncJobs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetContext({});
    mockHttp.put.mockResolvedValue({ success: true });
  });

  it('sends the cancel request when a content sync job is canceled from the table', async () => {
    mockSyncJobs(createSyncJob('content-job-id', SyncJobType.FULL));
    renderSyncJobs(connector);

    await confirmCancel();

    await waitFor(() =>
      expect(mockHttp.put).toHaveBeenCalledWith(
        '/internal/content_connectors/connectors/content-job-id/cancel_sync'
      )
    );
  });

  it('sends the cancel request when an access control sync job is canceled from the table', async () => {
    mockSyncJobs(createSyncJob('access-control-job-id', SyncJobType.ACCESS_CONTROL));
    renderSyncJobs({
      ...connector,
      configuration: { use_document_level_security: { value: true } },
      features: { document_level_security: { enabled: true } },
    } as unknown as Connector);

    fireEvent.click(await screen.findByRole('button', { name: /Content syncs/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Access control syncs/ }));

    await confirmCancel();

    await waitFor(() =>
      expect(mockHttp.put).toHaveBeenCalledWith(
        '/internal/content_connectors/connectors/access-control-job-id/cancel_sync'
      )
    );
  });
});
