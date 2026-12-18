/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENABLE_AGENT_LIST_OVERVIEW_FLAG } from '../../../common/constants';
import type { FleetRequestHandlerContext } from '../../types';

/**
 * Whether the agent list overview is enabled, gated by the `fleet.enableAgentListOverview`
 * flag (fallback false). The flag is read for the request, so the decision follows the flag.
 */
export const isAgentListOverviewEnabled = async (
  context: FleetRequestHandlerContext
): Promise<boolean> => {
  const { featureFlags } = await context.core;
  return featureFlags.getBooleanValue(ENABLE_AGENT_LIST_OVERVIEW_FLAG, false);
};
