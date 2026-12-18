/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentPolicy } from '../../../types';
import type { PLATFORM_TYPE } from '../../../hooks';
import { FIPS_SUPPORTED_PLATFORMS, FLEET_SERVER_FIPS_SUPPORTED_PLATFORMS } from '../../../hooks';

/** FIPS install commands are shown by default when Kibana runs in FIPS mode or the policy already has FIPS agents. */
export const getDefaultFipsEnabled = (
  isFipsEnabled: boolean | undefined,
  agentPolicy: AgentPolicy | undefined
): boolean => Boolean(isFipsEnabled) || (agentPolicy?.fips_agents ?? 0) > 0;

/** Policies that need `--install-servers` are limited to the FIPS packages that ship the server components. */
export const getFipsSupportedPlatforms = (showInstallServers: boolean): readonly PLATFORM_TYPE[] =>
  showInstallServers ? FLEET_SERVER_FIPS_SUPPORTED_PLATFORMS : FIPS_SUPPORTED_PLATFORMS;
