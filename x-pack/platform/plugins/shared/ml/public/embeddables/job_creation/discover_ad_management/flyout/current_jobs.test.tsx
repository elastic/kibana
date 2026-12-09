/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { JobForIndices } from '../../../../../common/types/jobs_for_indices';
import {
  getSelectedJobId$,
  getShowAnomalies$,
  setSelectedJobId,
  setShowAnomalies,
} from '../../../../application/components/job_suggestion/selected_job';
import { CurrentJobs } from './current_jobs';

const mockJobsForIndices = jest.fn();

// The same api each render, as the real context gives.
const mockMlApi = { jobs: { jobsForIndices: mockJobsForIndices } };

jest.mock('../../../../application/contexts/kibana', () => ({
  useMlApi: () => mockMlApi,
}));

const job = (jobId: string, datafeedIndices: string[], description = ''): JobForIndices => ({
  jobId,
  description,
  datafeedIndices,
});
const found = (...jobs: JobForIndices[]) => ({ jobs });

describe('CurrentJobs', () => {
  const renderIt = () =>
    render(
      <I18nProvider>
        <CurrentJobs indexPattern="logs-*" />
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
});
