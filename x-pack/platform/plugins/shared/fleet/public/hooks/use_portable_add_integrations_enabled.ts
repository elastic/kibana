/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG } from '../../common/constants';

import { useStartServices } from '.';

/**
 * Whether the portable Add integration modal and the new integrations catalogue are enabled through
 * the `fleet.enablePortableAddIntegrations` feature flag.
 */
export const usePortableAddIntegrationsEnabled = (): boolean => {
  const { featureFlags } = useStartServices();

  return featureFlags.useBooleanValue(ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG, false);
};
