/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LICENSE_FOR_AGENT_ROLLBACK } from '../../../../../../../common/constants';
import { ExperimentalFeaturesService } from '../../../../services';
import { useLicense } from '../../../../hooks';

/** Whether agents can be rolled back: the feature is on and the license allows it. */
export const useIsRollbackEnabled = (): boolean => {
  const licenseService = useLicense();

  return (
    ExperimentalFeaturesService.get().enableAgentRollback &&
    licenseService.hasAtLeast(LICENSE_FOR_AGENT_ROLLBACK)
  );
};
