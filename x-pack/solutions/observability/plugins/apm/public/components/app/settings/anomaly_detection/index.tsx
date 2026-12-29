/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiPanel, EuiEmptyPrompt } from '@elastic/eui';
import type { APIReturnType } from '@kbn/apm-api-shared';
import { ML_ERRORS } from '../../../../../common/anomaly_detection';
import { useApmPluginContext } from '../../../../context/apm_plugin/use_apm_plugin_context';
import { JobsList } from './jobs_list';
import { AddEnvironments } from './add_environments';
import { LicensePrompt } from '../../../shared/license_prompt';
import { useLicenseContext } from '../../../../context/license/use_license_context';
import { useAnomalyDetectionJobsContext } from '../../../../context/anomaly_detection_jobs/use_anomaly_detection_jobs_context';
import { useHasApmData } from '../../../routing/templates/apm_main_template/use_has_apm_data';

export type AnomalyDetectionApiResponse =
  APIReturnType<'GET /internal/apm/settings/anomaly-detection/jobs'>;

export function AnomalyDetection() {
  const plugin = useApmPluginContext();
  const canGetJobs = !!plugin.core.application.capabilities.ml?.canGetJobs;
  const license = useLicenseContext();
  const hasValidLicense = license?.isActive && license?.hasAtLeast('platinum');

  const { hasApmData } = useHasApmData();
  const [viewAddEnvironments, setViewAddEnvironments] = useState(false);

  const {
    anomalyDetectionJobsStatus,
    anomalyDetectionJobsRefetch,
    anomalyDetectionJobsData = {
      jobs: [],
      hasLegacyJobs: false,
    } as AnomalyDetectionApiResponse,
    anomalyDetectionSetupState,
  } = useAnomalyDetectionJobsContext();

  if (!hasValidLicense) {
    return (
      <EuiPanel hasBorder={true}>
        <LicensePrompt text={ML_ERRORS.INVALID_LICENSE} />
      </EuiPanel>
    );
  }

  if (!canGetJobs) {
    return (
      <EuiPanel>
        <EuiEmptyPrompt iconType="warning" body={<>{ML_ERRORS.MISSING_READ_PRIVILEGES}</>} />
      </EuiPanel>
    );
  }

  return (
    <>
      {viewAddEnvironments && hasApmData !== false ? (
        <AddEnvironments
          currentEnvironments={anomalyDetectionJobsData.jobs.map(({ environment }) => environment)}
          onCreateJobSuccess={() => {
            anomalyDetectionJobsRefetch();
            setViewAddEnvironments(false);
          }}
          onCancel={() => {
            setViewAddEnvironments(false);
          }}
        />
      ) : (
        <JobsList
          data={anomalyDetectionJobsData}
          status={anomalyDetectionJobsStatus}
          setupState={anomalyDetectionSetupState}
          hasApmData={hasApmData}
          onAddEnvironments={() => {
            setViewAddEnvironments(true);
          }}
          onUpdateComplete={() => {
            anomalyDetectionJobsRefetch();
          }}
        />
      )}
    </>
  );
}
