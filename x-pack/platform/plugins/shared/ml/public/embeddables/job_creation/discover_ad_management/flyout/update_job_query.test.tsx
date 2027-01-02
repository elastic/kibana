/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { Subject } from 'rxjs';
import { getJobRerun$ } from '../../../../application/components/job_suggestion/job_rerun';
import { UpdateJobQuery } from './update_job_query';

const mockJobs = jest.fn();
const mockRerunJob = jest.fn();
const mockGetQuery = jest.fn();
const mockGetFilters = jest.fn();
const mockGetDataView = jest.fn();
// Discover's query bar and filters, which the test changes
const mockQueryUpdates$ = new Subject<void>();
const mockFilterUpdates$ = new Subject<void>();
// The page's time range, which ends in the past
const TIME_RANGE = { start: 1000, end: 2000 };
const mockGetBounds = jest.fn(() => ({
  min: { valueOf: () => TIME_RANGE.start },
  max: { valueOf: () => TIME_RANGE.end },
}));

// The same api and services each render, as the real context gives.
const mockMlApi = { jobs: { jobs: mockJobs } };
const mockServices = {
  uiSettings: { get: () => false },
  data: {
    dataViews: { get: mockGetDataView },
    query: {
      queryString: { getQuery: mockGetQuery, getUpdates$: () => mockQueryUpdates$ },
      filterManager: { getFilters: mockGetFilters, getUpdates$: () => mockFilterUpdates$ },
      timefilter: { timefilter: { getBounds: mockGetBounds } },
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
    mockRerunJob.mockResolvedValue(undefined);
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

    const applyButton = screen.getByTestId('mlDiscoverADManagementUpdateQueryApplyDiscover');
    await waitFor(() => expect(applyButton).toBeEnabled());

    fireEvent.click(applyButton);

    expect(editorText()).toContain('host.name');
    expect(mockGetDataView).toHaveBeenCalledWith('data-view');
    expect(JSON.parse(editorText())).toHaveProperty('bool');
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun')).toBeEnabled();
    // It is already applied
    expect(applyButton).toBeDisabled();
  });

  it("can be applied again once Discover's query or the editor's query changes", async () => {
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));
    const applyButton = screen.getByTestId('mlDiscoverADManagementUpdateQueryApplyDiscover');
    await waitFor(() => expect(applyButton).toBeEnabled());
    fireEvent.click(applyButton);
    expect(applyButton).toBeDisabled();

    // Formatted differently, it is the same query
    fireEvent.change(screen.getByTestId('mockEditor'), {
      target: { value: JSON.stringify(JSON.parse(editorText())) },
    });
    expect(applyButton).toBeDisabled();

    mockGetQuery.mockReturnValue({ language: 'kuery', query: 'host.name: "b"' });
    act(() => mockQueryUpdates$.next());
    await waitFor(() => expect(applyButton).toBeEnabled());

    fireEvent.click(applyButton);
    expect(editorText()).toContain('"b"');
    expect(applyButton).toBeDisabled();

    mockGetFilters.mockReturnValue([
      { meta: { type: 'custom' }, query: { term: { 'service.name': 'web' } } },
    ]);
    act(() => mockFilterUpdates$.next());
    await waitFor(() => expect(applyButton).toBeEnabled());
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

  it('re-runs the job with the edited query over the current time range once it is confirmed', async () => {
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
      timeRange: TIME_RANGE,
    });
  });

  it('re-runs the job over all of the data when it is chosen, which is a change on its own', async () => {
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));
    const rerunButton = screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun');
    expect(rerunButton).toBeDisabled();

    fireEvent.click(screen.getByLabelText('All data'));
    expect(rerunButton).toBeEnabled();
    fireEvent.click(screen.getByLabelText('Current time range'));
    expect(rerunButton).toBeDisabled();
    fireEvent.click(screen.getByLabelText('All data'));
    fireEvent.click(screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun'));
    expect(screen.getByText(/analyzes all of the data the new query finds/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    expect(mockRerunJob).toHaveBeenCalledWith(
      expect.objectContaining({ query: JOB_QUERY, timeRange: undefined })
    );
  });

  it('is no longer a change once the job has been re-run with the time range', async () => {
    mockRerunJob.mockImplementation(async ({ jobId: id }: { jobId: string }) => {
      getJobRerun$(id).next({ status: 'finished' });
    });
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));
    const rerunButton = screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun');

    fireEvent.click(screen.getByLabelText('All data'));
    fireEvent.click(rerunButton);
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    await waitFor(() => expect(rerunButton).toBeDisabled());
    fireEvent.click(screen.getByLabelText('Current time range'));
    expect(rerunButton).toBeEnabled();
  });

  it('shows the progress of the re-run, and does not allow another while it runs', async () => {
    renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));

    act(() => getJobRerun$(jobId).next({ status: 'inProgress', step: 'resetting' }));

    expect(screen.getByText('Resetting the job')).toBeInTheDocument();
    expect(screen.getByTestId('mockEditor')).toHaveAttribute('readonly');
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryApplyDiscover')).toBeDisabled();

    act(() => getJobRerun$(jobId).next({ status: 'inProgress', step: 'running', progress: 42 }));

    expect(screen.getByText('42% of the data analyzed')).toBeInTheDocument();
    expect(screen.getByLabelText('All data')).toBeDisabled();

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
    // Nothing says it has finished, as the chart shows the results
    expect(
      screen.queryByTestId('mlDiscoverADManagementUpdateQueryProgress')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryRerun')).toBeDisabled();
  });

  it('stops showing how the re-run ended once the panel is closed, but not one in progress', async () => {
    const { unmount } = renderIt('data-view');
    await waitFor(() => expect(editorText()).not.toBe(''));
    act(() =>
      getJobRerun$(jobId).next({ status: 'failed', step: 'resetting', error: 'cannot reset' })
    );
    expect(screen.getByTestId('mlDiscoverADManagementUpdateQueryFailed')).toBeInTheDocument();

    unmount();
    expect(getJobRerun$(jobId).getValue()).toBeUndefined();

    getJobRerun$(jobId).next({ status: 'inProgress', step: 'running' });
    renderIt('data-view').unmount();
    expect(getJobRerun$(jobId).getValue()).toEqual({ status: 'inProgress', step: 'running' });
  });

  it('says when the query of the job could not be loaded', async () => {
    mockJobs.mockRejectedValue(new Error('boom'));
    renderIt('data-view');

    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
});
