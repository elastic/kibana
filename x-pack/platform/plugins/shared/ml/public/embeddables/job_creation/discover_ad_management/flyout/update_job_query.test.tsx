/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { getJobRerun$ } from '../../../../application/components/job_suggestion/job_rerun';
import { UpdateJobQuery } from './update_job_query';

const mockJobs = jest.fn();
const mockRerunJob = jest.fn();
const mockGetQuery = jest.fn();
const mockGetFilters = jest.fn();
const mockGetDataView = jest.fn();

// The same api and services each render, as the real context gives.
const mockMlApi = { jobs: { jobs: mockJobs } };
const mockServices = {
  uiSettings: { get: () => false },
  data: {
    dataViews: { get: mockGetDataView },
    query: {
      queryString: { getQuery: mockGetQuery },
      filterManager: { getFilters: mockGetFilters },
    },
  },
};

jest.mock('../../../../application/contexts/kibana', () => ({
  useMlApi: () => mockMlApi,
  useMlKibana: () => ({ services: mockServices }),
}));

jest.mock('@kbn/data-plugin/public', () => ({
  getEsQueryConfig: () => ({
    allowLeadingWildcards: true,
    queryStringOptions: {},
    ignoreFilterIfFieldNotInIndex: false,
  }),
}));

// The code editor, as a text area
jest.mock('../../../../application/jobs/jobs_list/components/ml_job_editor', () => ({
  ML_EDITOR_MODE: { JSON: 'json' },
  MLJobEditor: ({
    value,
    onChange,
    readOnly,
  }: {
    value: string;
    onChange: (value: string) => void;
    readOnly: boolean;
  }) => (
    <textarea
      data-test-subj="mockEditor"
      value={value}
      readOnly={readOnly}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

jest.mock('../../../../application/components/job_suggestion/job_rerun', () => ({
  ...jest.requireActual('../../../../application/components/job_suggestion/job_rerun'),
  rerunJob: (...args: unknown[]) => mockRerunJob(...args),
}));

const JOB_QUERY = { bool: { must: [{ match_all: {} }] } };
const editorText = () => (screen.getByTestId('mockEditor') as HTMLTextAreaElement).value;

describe('UpdateJobQuery', () => {
  let jobCount = 0;
  let jobId = '';

  const renderIt = (dataViewId?: string) =>
    render(
      <I18nProvider>
        <UpdateJobQuery jobId={jobId} indexPattern="logs-*" dataViewId={dataViewId} />
      </I18nProvider>
    );

  beforeEach(() => {
    // The progress of the re-runs is kept for each job for the page
    jobCount++;
    jobId = `job-${jobCount}`;
    mockJobs.mockReset();
    mockJobs.mockImplementation(async (ids: string[]) => [
      { job_id: ids[0], datafeed_config: { datafeed_id: `datafeed-${ids[0]}`, query: JOB_QUERY } },
    ]);
    mockRerunJob.mockReset();
    mockGetQuery.mockReturnValue({ language: 'kuery', query: 'host.name: "a"' });
    mockGetFilters.mockReturnValue([]);
    mockGetDataView.mockResolvedValue({
      title: 'logs-*',
      fields: [],
      getFieldByName: () => undefined,
    });
  });

  it('shows the query of the job, and does not re-run it without changes', async () => {
    renderIt('data-view');

    await waitFor(() => expect(editorText()).toBe(JSON.stringify(JOB_QUERY, null, 2)));
    expect(mockJobs).toHaveBeenCalledWith([jobId]);
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun')).toBeDisabled();
  });

  it('shows the default query of a datafeed which does not set one', async () => {
    mockJobs.mockResolvedValue([{ job_id: jobId, datafeed_config: { datafeed_id: 'd' } }]);
    renderIt('data-view');

    await waitFor(() => expect(editorText()).toBe(JSON.stringify({ match_all: {} }, null, 2)));
  });

  it("replaces the query with Discover's query and filters", async () => {
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));

    fireEvent.click(screen.getByTestId('mlDiscoverADManagementUpdateQueryApplyDiscover'));

    await waitFor(() => expect(editorText()).toContain('host.name'));
    expect(mockGetDataView).toHaveBeenCalledWith('data-view');
    expect(JSON.parse(editorText())).toHaveProperty('bool');
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun')).toBeEnabled();
  });

  it("does not offer Discover's query when it is an ES|QL query", async () => {
    renderIt(undefined);
    await waitFor(() => expect(editorText()).not.toBe(''));

    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryApplyDiscover')).toBeDisabled();
  });

  it('does not re-run the job with a query which is not a JSON object', async () => {
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));

    fireEvent.change(screen.getByTestId('mockEditor'), { target: { value: '{ "bool": ' } });

    expect(screen.getByText('The query must be a JSON object.')).toBeInTheDocument();
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun')).toBeDisabled();
  });

  it('re-runs the job with the edited query once it is confirmed', async () => {
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));
    const query = { term: { 'host.name': 'b' } };

    fireEvent.change(screen.getByTestId('mockEditor'), {
      target: { value: JSON.stringify(query) },
    });
    fireEvent.click(screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun'));
    expect(mockRerunJob).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    expect(mockRerunJob).toHaveBeenCalledWith({
      mlApi: mockMlApi,
      jobId,
      indexPattern: 'logs-*',
      query,
    });
  });

  it('shows the progress of the re-run, and does not allow another while it runs', async () => {
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));

    act(() => getJobRerun$(jobId).next({ status: 'inProgress', step: 'resetting' }));

    expect(screen.getByText('Resetting the job')).toBeInTheDocument();
    expect(screen.getByTestId('mockEditor')).toHaveAttribute('readonly');
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryApplyDiscover')).toBeDisabled();

    act(() =>
      getJobRerun$(jobId).next({ status: 'failed', step: 'resetting', error: 'cannot reset' })
    );

    expect(await screen.findByText('cannot reset')).toBeInTheDocument();
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryFailed')).toHaveTextContent(
      'Resetting the job'
    );
  });

  it('loads the query again when the re-run finishes', async () => {
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));
    const updated = { term: { 'host.name': 'b' } };
    act(() => getJobRerun$(jobId).next({ status: 'inProgress', step: 'running' }));
    mockJobs.mockResolvedValue([
      { job_id: jobId, datafeed_config: { datafeed_id: 'd', query: updated } },
    ]);

    act(() => getJobRerun$(jobId).next({ status: 'finished' }));

    await waitFor(() => expect(editorText()).toBe(JSON.stringify(updated, null, 2)));
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryFinished')).toBeInTheDocument();
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun')).toBeDisabled();
  });

  it('says when the query of the job could not be loaded', async () => {
    mockJobs.mockRejectedValue(new Error('boom'));
    renderIt('data-view');

    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
});
