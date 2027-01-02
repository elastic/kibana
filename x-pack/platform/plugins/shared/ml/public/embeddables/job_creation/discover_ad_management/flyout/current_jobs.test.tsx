/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { JobForIndices } from '../../../../../common/types/jobs_for_indices';
import {
  getAutoApplyJobQuery$,
  getSelectedJobId$,
  getShowAnomalies$,
  setAutoApplyJobQuery,
  setSelectedJobId,
  setShowAnomalies,
} from '../../../../application/components/job_suggestion/selected_job';
import { CurrentJobs } from './current_jobs';

const mockJobsForIndices = jest.fn();
const mockJobs = jest.fn();
const mockSetQuery = jest.fn();
const mockAddFilters = jest.fn();
const mockRemoveFilter = jest.fn();
const mockGetFilters = jest.fn();
const DEFAULT_QUERY = { language: 'kuery', query: '' };

// The same api and services each render, as the real context gives.
const mockMlApi = { jobs: { jobsForIndices: mockJobsForIndices, jobs: mockJobs } };
const mockServices = {
  data: {
    query: {
      queryString: { setQuery: mockSetQuery, getDefaultQuery: () => DEFAULT_QUERY },
      filterManager: {
        addFilters: mockAddFilters,
        removeFilter: mockRemoveFilter,
        getFilters: mockGetFilters,
      },
    },
  },
};

jest.mock('../../../../application/contexts/kibana', () => ({
  useMlApi: () => mockMlApi,
  useMlKibana: () => ({ services: mockServices }),
}));

const job = (jobId: string, datafeedIndices: string[], description = ''): JobForIndices => ({
  jobId,
  description,
  datafeedIndices,
});
const found = (...jobs: JobForIndices[]) => ({ jobs });

describe('CurrentJobs', () => {
  const renderIt = (dataViewId: string | undefined = 'my-data-view') =>
    render(
      <I18nProvider>
        <CurrentJobs indexPattern="logs-*" dataViewId={dataViewId} />
      </I18nProvider>
    );

  it('lists the id and description of the jobs for the indices of the index pattern', async () => {
    mockJobsForIndices.mockResolvedValue(found(job('mine', ['logs-*'], 'Watches the logs')));
    renderIt();

    expect(await screen.findByText('mine')).toBeInTheDocument();
    expect(screen.getByText('Watches the logs')).toBeInTheDocument();
    expect(mockJobsForIndices).toHaveBeenCalledWith(['logs-*']);
  });

  it('says when there are no jobs', async () => {
    mockJobsForIndices.mockResolvedValue(found());
    renderIt();

    expect(await screen.findByTestId('mlDiscoverADManagementCurrentJobsEmpty')).toBeInTheDocument();
  });

  it('says when the jobs could not be loaded', async () => {
    mockJobsForIndices.mockRejectedValue(new Error('boom'));
    renderIt();

    expect(await screen.findByText('The jobs could not be loaded')).toBeInTheDocument();
  });

  describe('selecting a job', () => {
    const getRadio = (testSubj: string) => within(screen.getByTestId(testSubj)).getByRole('radio');

    beforeEach(() => {
      window.localStorage.clear();
      setSelectedJobId('logs-*', undefined);
      setShowAnomalies('logs-*', true);
      mockJobsForIndices.mockResolvedValue(found(job('a', ['logs-*']), job('b', ['logs-*'])));
    });

    it('has no job selected by default', async () => {
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadioNone');
      expect(getRadio('mlDiscoverADManagementCurrentJobRadioNone')).toBeChecked();
      expect(getRadio('mlDiscoverADManagementCurrentJobRadio-a')).not.toBeChecked();
    });

    it('shows the job which is selected', async () => {
      setSelectedJobId('logs-*', 'b');
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-b');
      expect(getRadio('mlDiscoverADManagementCurrentJobRadio-b')).toBeChecked();
      expect(getRadio('mlDiscoverADManagementCurrentJobRadioNone')).not.toBeChecked();
    });

    it('selects a job, then another, then no job', async () => {
      renderIt();

      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-a');
      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadio-a'));
      expect(getSelectedJobId$('logs-*').getValue()).toBe('a');
      expect(getRadio('mlDiscoverADManagementCurrentJobRadio-a')).toBeChecked();

      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadio-b'));
      expect(getSelectedJobId$('logs-*').getValue()).toBe('b');

      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadioNone'));
      expect(getSelectedJobId$('logs-*').getValue()).toBeUndefined();
      expect(getRadio('mlDiscoverADManagementCurrentJobRadioNone')).toBeChecked();
    });

    it('shows the anomalies of the job which is selected', async () => {
      setShowAnomalies('logs-*', false);
      renderIt();

      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-a');
      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadio-a'));

      expect(getShowAnomalies$('logs-*').getValue()).toBe(true);
    });

    it('does not offer no job when there are no jobs', async () => {
      mockJobsForIndices.mockResolvedValue(found());
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobsEmpty');
      expect(
        screen.queryByTestId('mlDiscoverADManagementCurrentJobRadioNone')
      ).not.toBeInTheDocument();
    });
  });

  describe('applying the query of the selected job automatically', () => {
    const getRadio = (testSubj: string) => within(screen.getByTestId(testSubj)).getByRole('radio');
    const queries: Record<string, object> = {
      a: { term: { 'host.name': 'a' } },
      b: { term: { 'host.name': 'b' } },
    };
    const getCheckbox = () =>
      screen.getByTestId('mlDiscoverADManagementCurrentJobsAutoApplyQuery') as HTMLInputElement;

    beforeEach(() => {
      window.localStorage.clear();
      setSelectedJobId('logs-*', undefined);
      setAutoApplyJobQuery(false);
      mockJobsForIndices.mockResolvedValue(found(job('a', ['logs-*']), job('b', ['logs-*'])));
      mockJobs.mockReset();
      mockJobs.mockImplementation(async ([id]: string[]) => [
        { job_id: id, datafeed_config: { query: queries[id] ?? { match_all: {} } } },
      ]);
      [mockSetQuery, mockAddFilters, mockRemoveFilter].forEach((mock) => mock.mockReset());
      // Discover has the filter of job a, and one of its own
      mockGetFilters.mockReturnValue([
        { meta: { type: 'custom', alias: 'a' }, query: queries.a },
        { meta: { type: 'phrase', key: 'service.name' } },
      ]);
    });

    it('is off by default, so selecting a job does not change Discover', async () => {
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-a');

      expect(getCheckbox()).not.toBeChecked();
      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadio-a'));

      expect(mockJobs).not.toHaveBeenCalled();
      expect(mockSetQuery).not.toHaveBeenCalled();
    });

    it("clears Discover's query and adds the job's query as a filter when a job is selected", async () => {
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-b');
      fireEvent.click(getCheckbox());
      expect(getAutoApplyJobQuery$().getValue()).toBe(true);

      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadio-b'));

      await waitFor(() =>
        expect(mockAddFilters).toHaveBeenCalledWith([
          expect.objectContaining({
            query: queries.b,
            meta: expect.objectContaining({ alias: 'b', index: 'my-data-view' }),
          }),
        ])
      );
      expect(mockSetQuery).toHaveBeenCalledWith(DEFAULT_QUERY);
    });

    it('replaces the filters of all the listed jobs, and removes them when no job is selected', async () => {
      // Job a's filter was applied before auto-apply was turned off and job b selected
      setSelectedJobId('logs-*', 'b');
      setAutoApplyJobQuery(true);
      const filterOf = (alias: string) => ({ meta: { type: 'custom', alias } });
      mockGetFilters.mockReturnValue([
        filterOf('a'),
        filterOf('b'),
        filterOf('not-listed'),
        { meta: { type: 'phrase', key: 'service.name' } },
      ]);
      const removedAliases = () =>
        mockRemoveFilter.mock.calls.map(([{ meta }]) => meta.alias).sort();
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-a');

      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadio-a'));
      await waitFor(() => expect(mockAddFilters).toHaveBeenCalled());
      // Not Discover's own filter, or a filter labelled with a job which isn't listed
      expect(removedAliases()).toEqual(['a', 'b']);

      mockRemoveFilter.mockReset();
      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadioNone'));
      expect(removedAliases()).toEqual(['a', 'b']);
    });

    it('applies the query of the job which is already selected when it is turned on', async () => {
      setSelectedJobId('logs-*', 'a');
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-a');

      fireEvent.click(getCheckbox());

      await waitFor(() =>
        expect(mockAddFilters).toHaveBeenCalledWith([expect.objectContaining({ query: queries.a })])
      );
      // The filter it already had is replaced, rather than added twice
      expect(mockRemoveFilter).toHaveBeenCalledTimes(1);
    });

    it("only clears Discover's query for a job which analyzes all of the data", async () => {
      setAutoApplyJobQuery(true);
      mockJobsForIndices.mockResolvedValue(found(job('all', ['logs-*'])));
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-all');

      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadio-all'));

      await waitFor(() => expect(mockSetQuery).toHaveBeenCalledWith(DEFAULT_QUERY));
      expect(mockAddFilters).not.toHaveBeenCalled();
    });

    it('says when the query of the job could not be applied', async () => {
      setAutoApplyJobQuery(true);
      mockJobs.mockRejectedValue(new Error('boom'));
      renderIt();
      await screen.findByTestId('mlDiscoverADManagementCurrentJobRadio-a');

      fireEvent.click(getRadio('mlDiscoverADManagementCurrentJobRadio-a'));

      expect(await screen.findByText('boom')).toBeInTheDocument();
      expect(getSelectedJobId$('logs-*').getValue()).toBe('a');
    });
  });
});
