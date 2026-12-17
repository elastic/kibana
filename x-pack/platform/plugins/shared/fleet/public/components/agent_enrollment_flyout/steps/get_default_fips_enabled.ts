/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentPolicy } from '../../../types';

/** FIPS install commands are shown by default when Kibana runs in FIPS mode or the policy already has FIPS agents. */
export const getDefaultFipsEnabled = (
  isFipsEnabled: boolean | undefined,
  agentPolicy: AgentPolicy | undefined
): boolean => Boolean(isFipsEnabled) || (agentPolicy?.fips_agents ?? 0) > 0;
