/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';

import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import type { ConnectorSyncJob } from '../..';
import { SyncJobType, SyncStatus } from '../..';
import { SyncJobsTable } from './sync_jobs_table';

const syncJob = (fields: Partial<ConnectorSyncJob>) =>
  ({
    completed_at: null,
    deleted_document_count: 0,
    indexed_document_count: 1,
    started_at: '2026-12-17T08:00:00Z',
    status: SyncStatus.IN_PROGRESS,
    ...fields,
  }) as ConnectorSyncJob;

const renderTable = (syncJobs: ConnectorSyncJob[]) =>
  render(
    <I18nProvider>
      <SyncJobsTable
        onPaginate={() => {}}
        pagination={{ pageIndex: 0, pageSize: 10, totalItemCount: syncJobs.length }}
        syncJobs={syncJobs}
        type="content"
        cancelConfirmModalProps={{
          isLoading: false,
          onConfirmCb: () => {},
          setSyncJobIdToCancel: () => {},
        }}
      />
    </I18nProvider>
  );

describe('SyncJobsTable', () => {
  it('labels a streaming job and does not offer to cancel it', () => {
    renderTable([
      syncJob({ id: 'connectorId-streaming', job_type: SyncJobType.STREAMING }),
      syncJob({ id: 'job-1', job_type: SyncJobType.FULL }),
    ]);

    expect(screen.getByText('Streaming')).toBeInTheDocument();
    expect(screen.getByText('Full content')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Cancel this sync job')).toHaveLength(1);
  });

  it('treats a job with the streaming id as streaming when it is stored with a released job type', () => {
    renderTable([syncJob({ id: 'connectorId-streaming', job_type: SyncJobType.FULL })]);

    expect(screen.getByText('Streaming')).toBeInTheDocument();
    expect(screen.queryByText('Full content')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Cancel this sync job')).not.toBeInTheDocument();
  });

  it('renders a job of a type it does not know', () => {
    renderTable([syncJob({ id: 'job-2', job_type: 'later' as SyncJobType })]);

    expect(screen.getByText('Sync in progress')).toBeInTheDocument();
  });
});
