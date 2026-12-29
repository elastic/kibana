/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DATAFEED_STATE, JOB_STATE } from '@kbn/ml-plugin/common';
import { AnomalyDetectionSetupState } from '../../../../../common/anomaly_detection/get_anomaly_detection_setup_state';
import type { ApmPluginContextValue } from '../../../../context/apm_plugin/apm_plugin_context';
import { MockApmPluginContextWrapper } from '../../../../context/apm_plugin/mock_apm_plugin_context';
import { useAnomalyDetectionJobsContext } from '../../../../context/anomaly_detection_jobs/use_anomaly_detection_jobs_context';
import { MockUrlParamsContextProvider } from '../../../../context/url_params_context/mock_url_params_context_provider';
import { FETCH_STATUS } from '../../../../hooks/use_fetcher';
import { useHasApmData } from '../../../routing/templates/apm_main_template/use_has_apm_data';
import { AnomalyDetection } from '.';

jest.mock('../../../routing/templates/apm_main_template/use_has_apm_data');
jest.mock('../../../../context/anomaly_detection_jobs/use_anomaly_detection_jobs_context');
jest.mock('../../../../context/license/use_license_context', () => ({
  useLicenseContext: () => ({ isActive: true, hasAtLeast: () => true }),
}));
jest.mock('../../../../hooks/use_ml_manage_jobs_href', () => ({
  useMlManageJobsHref: () => '/ml/jobs',
}));
jest.mock('../../../shared/links/machine_learning_links/mlexplorer_link', () => ({
  MLExplorerLink: () => null,
}));
jest.mock('@kbn/ml-plugin/public', () => ({
  ...jest.requireActual('@kbn/ml-plugin/public'),
  MLJobsAwaitingNodeWarning: () => null,
}));
jest.mock('./add_environments', () => ({
  AddEnvironments: () => <div data-test-subj="addEnvironments" />,
}));

const NO_DATA_CALLOUT = 'apmAnomalyDetectionNoDataCallout';
const NO_DATA_REASON = 'Add APM data before creating anomaly detection jobs';
const NO_PERMISSION_REASON = "Your user role doesn't have permissions to create jobs";

const job = {
  jobId: 'apm-production',
  environment: 'production',
  version: 3,
  jobState: JOB_STATE.OPENED,
  datafeedState: DATAFEED_STATE.STARTED,
};

const mockHasApmData = (hasApmData: boolean | undefined) =>
  jest.mocked(useHasApmData).mockReturnValue({ hasApmData, isCheckingApmData: false });

const renderAnomalyDetection = ({
  jobs = [],
  setupState = AnomalyDetectionSetupState.NoJobs,
  canSave = true,
}: {
  jobs?: Array<typeof job>;
  setupState?: AnomalyDetectionSetupState;
  canSave?: boolean;
} = {}) => {
  jest.mocked(useAnomalyDetectionJobsContext).mockReturnValue({
    anomalyDetectionJobsData: { jobs, hasLegacyJobs: false },
    anomalyDetectionJobsStatus: FETCH_STATUS.SUCCESS,
    anomalyDetectionJobsRefetch: jest.fn(),
    anomalyDetectionSetupState: setupState,
  });

  const contextValue = {
    core: {
      application: {
        capabilities: { apm: { 'settings:save': canSave }, ml: { canGetJobs: true } },
      },
    },
  } as unknown as ApmPluginContextValue;

  return render(
    <MemoryRouter>
      <MockApmPluginContextWrapper value={contextValue}>
        <MockUrlParamsContextProvider>
          <AnomalyDetection />
        </MockUrlParamsContextProvider>
      </MockApmPluginContextWrapper>
    </MemoryRouter>
  );
};

describe('AnomalyDetection', () => {
  it('disables job creation and explains why when there is no APM data', async () => {
    mockHasApmData(false);
    renderAnomalyDetection();

    expect(screen.getByTestId(NO_DATA_CALLOUT)).toBeInTheDocument();
    expect(screen.queryByTestId('apmMLCalloutCreateMlJobButton')).not.toBeInTheDocument();

    const createJobButton = screen.getByTestId('apmJobsListCreateJobButton');
    expect(createJobButton).toBeDisabled();

    fireEvent.mouseOver(createJobButton);
    expect(await screen.findByText(NO_DATA_REASON)).toBeInTheDocument();
  });

  it('keeps showing existing jobs when there is no APM data', () => {
    mockHasApmData(false);
    renderAnomalyDetection({ jobs: [job], setupState: AnomalyDetectionSetupState.UpToDate });

    expect(screen.getByText('production')).toBeInTheDocument();
    expect(screen.getByTestId('apmJobsListManageJobsButton')).toHaveAttribute('href', '/ml/jobs');
    expect(screen.getByTestId('apmJobsListCreateJobButton')).toBeDisabled();
  });

  it.each([
    [AnomalyDetectionSetupState.UpgradeableJobs, 'apmMLCalloutUpdateJobsButton'],
    [AnomalyDetectionSetupState.LegacyJobs, 'apmMLCalloutReviewJobsButton'],
  ])('keeps the %s callout when there is no APM data', (setupState, buttonTestSubj) => {
    mockHasApmData(false);
    renderAnomalyDetection({ jobs: [job], setupState });

    expect(screen.getByTestId(buttonTestSubj)).toBeInTheDocument();
    expect(screen.queryByTestId(NO_DATA_CALLOUT)).not.toBeInTheDocument();
    expect(screen.getByTestId('apmJobsListCreateJobButton')).toBeDisabled();
  });

  it.each(['apmJobsListCreateJobButton', 'apmMLCalloutCreateMlJobButton'])(
    'opens the environment selection from %s when there is APM data',
    (testSubj) => {
      mockHasApmData(true);
      renderAnomalyDetection();

      fireEvent.click(screen.getByTestId(testSubj));

      expect(screen.getByTestId('addEnvironments')).toBeInTheDocument();
    }
  );

  it('keeps both create job buttons enabled when we do not know if there is APM data', () => {
    mockHasApmData(undefined);
    renderAnomalyDetection();

    expect(screen.getByTestId('apmJobsListCreateJobButton')).toBeEnabled();
    expect(screen.getByTestId('apmMLCalloutCreateMlJobButton')).toBeEnabled();
    expect(screen.queryByTestId(NO_DATA_CALLOUT)).not.toBeInTheDocument();
  });

  it('shows the permission reason first when the user cannot create jobs', async () => {
    mockHasApmData(false);
    renderAnomalyDetection({ canSave: false });

    const createJobButton = screen.getByTestId('apmJobsListCreateJobButton');
    expect(createJobButton).toBeDisabled();

    fireEvent.mouseOver(createJobButton);
    expect(await screen.findByText(NO_PERMISSION_REASON)).toBeInTheDocument();
    expect(screen.queryByText(NO_DATA_REASON)).not.toBeInTheDocument();
    expect(screen.queryByTestId(NO_DATA_CALLOUT)).not.toBeInTheDocument();
  });
});
