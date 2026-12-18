/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FeatureFlagsStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { EVALS_ON_DEMAND_RUNS_FLAG } from '../../common/ci_runs/ci_runs';

const disabled = () => false;

/** Whether on-demand suite runs are turned on for this deployment. */
export const useOnDemandRunsEnabled = (): boolean => {
  const {
    services: { featureFlags },
  } = useKibana<{ featureFlags?: FeatureFlagsStart }>();
  const useBooleanValue = featureFlags?.useBooleanValue ?? disabled;
  return useBooleanValue(EVALS_ON_DEMAND_RUNS_FLAG, false);
};
