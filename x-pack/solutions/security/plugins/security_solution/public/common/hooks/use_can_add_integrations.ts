/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_FEATURE_ID } from '../../../common';
import { useKibana } from '../lib/kibana';

export const useCanAddIntegrations = (): boolean => {
  const {
    services: { application },
  } = useKibana();

  const hasSearchAILakeConfigurations =
    application.capabilities[SECURITY_FEATURE_ID]?.configurations === true;

  return application.capabilities.fleet?.read === true && !hasSearchAILakeConfigurations;
};
