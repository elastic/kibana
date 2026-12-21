/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentPolicy, PackagePolicy } from '../../../types';
import type { PLATFORM_TYPE } from '../../../hooks';
import {
  APM_SERVER_FIPS_SUPPORTED_PLATFORMS,
  FIPS_SUPPORTED_PLATFORMS,
  FLEET_SERVER_FIPS_SUPPORTED_PLATFORMS,
} from '../../../hooks';

/** FIPS install commands are shown by default when Kibana runs in FIPS mode or the policy already has FIPS agents. */
export const getDefaultFipsEnabled = (
  isFipsEnabled: boolean | undefined,
  agentPolicy: AgentPolicy | undefined
): boolean => Boolean(isFipsEnabled) || (agentPolicy?.fips_agents ?? 0) > 0;

/**
 * Platforms with a FIPS package that can run every server component the policy needs
 * (the inputs that trigger `--install-servers`). Cloudbeat has no FIPS build.
 */
export const getFipsSupportedPlatforms = (
  packagePolicies: PackagePolicy[]
): readonly PLATFORM_TYPE[] => {
  const inputTypes = packagePolicies.flatMap(({ inputs }) =>
    (inputs ?? []).map(({ type }) => type)
  );

  if (inputTypes.some((type) => type.startsWith('cloudbeat'))) {
    return [];
  }

  const serverPlatforms = [
    ...(inputTypes.includes('fleet-server') ? [FLEET_SERVER_FIPS_SUPPORTED_PLATFORMS] : []),
    ...(inputTypes.includes('apm') ? [APM_SERVER_FIPS_SUPPORTED_PLATFORMS] : []),
  ];

  return FIPS_SUPPORTED_PLATFORMS.filter((platform) =>
    serverPlatforms.every((platforms) => platforms.includes(platform))
  );
};
