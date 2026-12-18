/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENABLE_AGENT_LIST_OVERVIEW_FLAG } from '../../common/constants';

import { useStartServices } from '.';

/**
 * Whether the agent list overview (the "By version" view and the fleet insights panel)
 * is enabled. Gated by the `fleet.enableAgentListOverview` flag (fallback false).
 */
export const useAgentListOverview = (): { isAgentListOverviewEnabled: boolean } => {
  const { featureFlags } = useStartServices();
  const isAgentListOverviewEnabled = featureFlags.useBooleanValue(
    ENABLE_AGENT_LIST_OVERVIEW_FLAG,
    false
  );
  return { isAgentListOverviewEnabled };
};
