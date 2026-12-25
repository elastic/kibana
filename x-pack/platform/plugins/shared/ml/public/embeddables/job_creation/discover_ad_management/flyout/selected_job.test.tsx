/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import {
  getSelectedJobId$,
  setSelectedJobId,
} from '../../../../application/components/job_suggestion/selected_job';
import { getJobRerun$ } from '../../../../application/components/job_suggestion/job_rerun';
import { SelectedJob } from './selected_job';

const mockJobs = jest.fn();

// The same api each render, as the real context gives.
const mockMlApi = { jobs: { jobs: mockJobs } };

const mockGetUrl = jest.fn();
const mockGetTime = jest.fn();
const mockAddFilters = jest.fn();
const mockSetQuery = jest.fn();
const DEFAULT_QUERY = { language: 'kuery', query: '' };

// The same services each render, as the real context gives.
const mockServices = {
  share: { url: { locators: { get: () => ({ getUrl: mockGetUrl }) } } },
  data: {
    query: {
      filterManager: { addFilters: mockAddFilters },
      queryString: { setQuery: mockSetQuery, getDefaultQuery: () => DEFAULT_QUERY },
      timefilter: { timefilter: { getTime: mockGetTime } },
    },
  },
};

jest.mock('../../../../application/contexts/kibana', () => ({
  useMlApi: () => mockMlApi,
  useMlKibana: () => ({ services: mockServices }),
}));

describe('SelectedJob', () => {
  const renderIt = (dataViewId?: string, onUpdateQuery?: () => void) =>
    render(
      <I18nProvider>
        <SelectedJob
          indexPattern="selected-*"
          dataViewId={dataViewId}
          onUpdateQuery={onUpdateQuery}
        />
      </I18nProvider>
    );

  beforeEach(() => {
    window.localStorage.clear();
    setSelectedJobId('selected-*', undefined);
    mockJobs.mockReset();
    mockJobs.mockResolvedValue([{ job_id: 'mine', description: 'Watches the logs' }]);
    mockGetTime.mockReturnValue({ from: 'now-7d', to: 'now' });
    mockGetUrl.mockImplementation(async (params: { page?: string; appId?: string }) =>
      params.page === 'explorer'
        ? '/app/ml/explorer?job=mine'
        : `/app/management/ml/${params.appId}`
    );
  });

  it('shows nothing when there is no job selected', () => {
    renderIt();
    expect(screen.queryByTestId('mlDiscoverADManagementSelectedJob')).not.toBeInTheDocument();
    expect(mockJobs).not.toHaveBeenCalled();
  });

  it('shows the id and description of the selected job', async () => {
    setSelectedJobId('selected-*', 'mine');
    renderIt();

    expect(screen.getByText('mine')).toBeInTheDocument();
    expect(await screen.findByText('Watches the logs')).toBeInTheDocument();
    expect(mockJobs).toHaveBeenCalledWith(['mine']);
  });

  it('shows the id when the description could not be loaded', async () => {
    mockJobs.mockRejectedValue(new Error('boom'));
    setSelectedJobId('selected-*', 'mine');
    renderIt();

    expect(await screen.findByText('mine')).toBeInTheDocument();
    expect(getSelectedJobId$('selected-*').getValue()).toBe('mine');
  });

  it('deselects the job when it no longer exists', async () => {
    mockJobs.mockRejectedValue({ body: { statusCode: 404, message: 'No known job' } });
    setSelectedJobId('selected-*', 'mine');
    renderIt();

    await waitFor(() => expect(getSelectedJobId$('selected-*').getValue()).toBeUndefined());
    expect(screen.queryByTestId('mlDiscoverADManagementSelectedJob')).not.toBeInTheDocument();
  });

  it('deselects the job when it is not among the jobs found', async () => {
    mockJobs.mockResolvedValue([]);
    setSelectedJobId('selected-*', 'mine');
    renderIt();

    await waitFor(() => expect(getSelectedJobId$('selected-*').getValue()).toBeUndefined());
  });

  it('follows the selection', async () => {
    renderIt();
    act(() => setSelectedJobId('selected-*', 'mine'));
    expect(await screen.findByText('mine')).toBeInTheDocument();

    act(() => setSelectedJobId('selected-*', undefined));
    expect(screen.queryByTestId('mlDiscoverADManagementSelectedJob')).not.toBeInTheDocument();
  });

  it('deselects the job with its button', async () => {
    setSelectedJobId('selected-*', 'mine');
    renderIt();

    fireEvent.click(await screen.findByTestId('mlDiscoverADManagementSelectedJobDeselect'));

    expect(getSelectedJobId$('selected-*').getValue()).toBeUndefined();
    expect(screen.queryByTestId('mlDiscoverADManagementSelectedJob')).not.toBeInTheDocument();
  });

  describe('viewing the job in Anomaly Explorer', () => {
    it('links to the page for the job and the time range of the chart, in a new tab', async () => {
      setSelectedJobId('selected-*', 'mine');
      renderIt();

      const button = await screen.findByTestId('mlDiscoverADManagementSelectedJobExplorer');

      expect(button).toHaveAttribute('href', '/app/ml/explorer?job=mine');
      expect(button).toHaveAttribute('target', '_blank');
      expect(mockGetUrl).toHaveBeenCalledWith({
        page: 'explorer',
        pageState: { jobIds: ['mine'], timeRange: { from: 'now-7d', to: 'now' } },
      });
    });

    it('is not shown without a job', () => {
      renderIt();
      expect(
        screen.queryByTestId('mlDiscoverADManagementSelectedJobExplorer')
      ).not.toBeInTheDocument();
    });

    it('is not shown when the page url could not be made', async () => {
      mockGetUrl.mockRejectedValue(new Error('boom'));
      setSelectedJobId('selected-*', 'mine');
      renderIt();

      expect(await screen.findByText('mine')).toBeInTheDocument();
      expect(
        screen.queryByTestId('mlDiscoverADManagementSelectedJobExplorer')
      ).not.toBeInTheDocument();
    });
  });

  describe('managing the job', () => {
    it('links to the jobs list filtered to the job, in a new tab', async () => {
      setSelectedJobId('selected-*', 'mine');
      renderIt();

      const button = await screen.findByTestId('mlDiscoverADManagementSelectedJobManage');

      expect(button).toHaveTextContent('Manage job');
      expect(button).toHaveAttribute(
        'href',
        "/app/management/ml/anomaly_detection?_a=(jobs:(queryText:'id:mine'))"
      );
      expect(button).toHaveAttribute('target', '_blank');
    });

    it('is not shown without a job', () => {
      renderIt();
      expect(
        screen.queryByTestId('mlDiscoverADManagementSelectedJobManage')
      ).not.toBeInTheDocument();
    });

    it('is not shown when the page url could not be made', async () => {
      mockGetUrl.mockRejectedValue(new Error('boom'));
      setSelectedJobId('selected-*', 'mine');
      renderIt();

      expect(await screen.findByText('mine')).toBeInTheDocument();
      expect(
        screen.queryByTestId('mlDiscoverADManagementSelectedJobManage')
      ).not.toBeInTheDocument();
    });
  });

  describe('applying the job query', () => {
    const query = { bool: { filter: [{ term: { 'http.response.status_code': 500 } }] } };
    const withQuery = (datafeedQuery: object) => [
      {
        job_id: 'mine',
        description: 'Watches the logs',
        datafeed_config: { query: datafeedQuery },
      },
    ];

    beforeEach(() => {
      mockAddFilters.mockReset();
      mockSetQuery.mockReset();
    });

    it("clears Discover's query and adds the job's query as a filter labelled with the job", async () => {
      mockJobs.mockResolvedValue(withQuery(query));
      setSelectedJobId('selected-*', 'mine');
      renderIt('my-data-view');

      fireEvent.click(await screen.findByTestId('mlDiscoverADManagementSelectedJobApplyQuery'));

      expect(mockAddFilters).toHaveBeenCalledWith([
        expect.objectContaining({
          query,
          meta: expect.objectContaining({ index: 'my-data-view', alias: 'mine', type: 'custom' }),
        }),
      ]);
      expect(mockSetQuery).toHaveBeenCalledWith(DEFAULT_QUERY);
    });

    it("only clears Discover's query when the job analyzes all of the data", async () => {
      mockJobs.mockResolvedValue(withQuery({ bool: { must: [{ match_all: {} }] } }));
      setSelectedJobId('selected-*', 'mine');
      renderIt('my-data-view');

      fireEvent.click(await screen.findByTestId('mlDiscoverADManagementSelectedJobApplyQuery'));

      expect(mockSetQuery).toHaveBeenCalledWith(DEFAULT_QUERY);
      expect(mockAddFilters).not.toHaveBeenCalled();
    });

    it("only adds the filter to an ES|QL query, which isn't cleared", async () => {
      mockJobs.mockResolvedValue(withQuery(query));
      setSelectedJobId('selected-*', 'mine');
      renderIt(undefined);

      fireEvent.click(await screen.findByTestId('mlDiscoverADManagementSelectedJobApplyQuery'));

      expect(mockAddFilters).toHaveBeenCalledWith([expect.objectContaining({ query })]);
      expect(mockSetQuery).not.toHaveBeenCalled();
    });

    it('is not shown with an ES|QL query when the job analyzes all of the data', async () => {
      mockJobs.mockResolvedValue(withQuery({ match_all: {} }));
      setSelectedJobId('selected-*', 'mine');
      renderIt(undefined);

      expect(await screen.findByText('Watches the logs')).toBeInTheDocument();
      expect(
        screen.queryByTestId('mlDiscoverADManagementSelectedJobApplyQuery')
      ).not.toBeInTheDocument();
    });

    it("is shown once a re-run has given the job's datafeed a query", async () => {
      mockJobs.mockResolvedValue(withQuery({ match_all: {} }));
      setSelectedJobId('selected-*', 'mine');
      renderIt(undefined);
      expect(await screen.findByText('Watches the logs')).toBeInTheDocument();
      expect(
        screen.queryByTestId('mlDiscoverADManagementSelectedJobApplyQuery')
      ).not.toBeInTheDocument();

      mockJobs.mockResolvedValue(withQuery(query));
      act(() => getJobRerun$('mine').next({ status: 'finished' }));

      expect(
        await screen.findByTestId('mlDiscoverADManagementSelectedJobApplyQuery')
      ).toBeInTheDocument();
    });

    it('is not shown when the job could not be loaded', async () => {
      mockJobs.mockRejectedValue(new Error('boom'));
      setSelectedJobId('selected-*', 'mine');
      renderIt('my-data-view');

      expect(await screen.findByText('mine')).toBeInTheDocument();
      expect(
        screen.queryByTestId('mlDiscoverADManagementSelectedJobApplyQuery')
      ).not.toBeInTheDocument();
    });
  });

  describe('the button to update the query of the job', () => {
    it('opens the panel which updates it', async () => {
      const onUpdateQuery = jest.fn();
      setSelectedJobId('selected-*', 'mine');
      renderIt('my-data-view', onUpdateQuery);

      fireEvent.click(await screen.findByTestId('mlDiscoverADManagementSelectedJobUpdateQuery'));

      expect(onUpdateQuery).toHaveBeenCalledTimes(1);
    });

    it('is not shown when it cannot be updated', async () => {
      setSelectedJobId('selected-*', 'mine');
      renderIt('my-data-view');

      expect(await screen.findByText('Watches the logs')).toBeInTheDocument();
      expect(
        screen.queryByTestId('mlDiscoverADManagementSelectedJobUpdateQuery')
      ).not.toBeInTheDocument();
    });
  });
});
