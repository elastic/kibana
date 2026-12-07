/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SERVERLESS_SELF_MANAGED_FLEET_SERVER_FLAG,
  SERVERLESS_SELF_MANAGED_FLEET_SERVER_FLAG_DEFAULT,
} from '../../common/constants';

import { useStartServices } from './use_core';

/**
 * Whether self-managed Fleet Servers can be added, and Fleet Server hosts with custom URLs
 * can be created. Always true outside serverless; in serverless, gated by the
 * `fleet.serverlessSelfManagedFleetServerEnabled` feature flag.
 */
export function useIsSelfManagedFleetServerAllowed(): boolean {
  const { cloud, featureFlags } = useStartServices();
  const isFlagEnabled = featureFlags.useBooleanValue(
    SERVERLESS_SELF_MANAGED_FLEET_SERVER_FLAG,
    SERVERLESS_SELF_MANAGED_FLEET_SERVER_FLAG_DEFAULT
  );
  return !cloud?.isServerlessEnabled || isFlagEnabled;
}
