/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/workflows/common/constants';
import { useKibana } from './use_kibana';

/** Whether the `workflows:experimentalFeatures` setting is on. A change needs a page reload. */
export const useWorkflowsExperimentalFeatures = (): boolean => {
  const {
    services: { settings },
  } = useKibana();
  return Boolean(settings?.client.get<boolean>(WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID, false));
};
