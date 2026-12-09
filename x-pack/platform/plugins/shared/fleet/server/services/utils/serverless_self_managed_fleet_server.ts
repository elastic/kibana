/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestHandlerContext } from '@kbn/core/server';

import {
  SERVERLESS_SELF_MANAGED_FLEET_SERVER_FLAG,
  SERVERLESS_SELF_MANAGED_FLEET_SERVER_FLAG_DEFAULT,
} from '../../../common/constants';

/**
 * The Kibana feature flag `fleet.serverlessSelfManagedFleetServerEnabled`, read for the request.
 * When enabled, serverless projects can add Fleet Server hosts with custom URLs.
 */
export const isServerlessSelfManagedFleetServerEnabled = async (
  context: Pick<RequestHandlerContext, 'core'>
): Promise<boolean> => {
  const { featureFlags } = await context.core;
  return featureFlags.getBooleanValue(
    SERVERLESS_SELF_MANAGED_FLEET_SERVER_FLAG,
    SERVERLESS_SELF_MANAGED_FLEET_SERVER_FLAG_DEFAULT
  );
};
