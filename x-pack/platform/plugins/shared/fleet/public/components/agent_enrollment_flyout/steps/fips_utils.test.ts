/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentPolicy } from '../../../types';
import { FIPS_SUPPORTED_PLATFORMS, FLEET_SERVER_FIPS_SUPPORTED_PLATFORMS } from '../../../hooks';

import { getDefaultFipsEnabled, getFipsSupportedPlatforms } from './fips_utils';

const policyWithFipsAgents = (fipsAgents?: number) =>
  ({ id: 'policy-1', fips_agents: fipsAgents }) as AgentPolicy;

describe('getDefaultFipsEnabled', () => {
  it('returns true when Kibana runs in FIPS mode', () => {
    expect(getDefaultFipsEnabled(true, undefined)).toBe(true);
    expect(getDefaultFipsEnabled(true, policyWithFipsAgents(0))).toBe(true);
  });

  it('returns true when the policy has FIPS agents', () => {
    expect(getDefaultFipsEnabled(false, policyWithFipsAgents(2))).toBe(true);
    expect(getDefaultFipsEnabled(undefined, policyWithFipsAgents(1))).toBe(true);
  });

  it('returns false when Kibana is not in FIPS mode and the policy has no FIPS agents', () => {
    expect(getDefaultFipsEnabled(false, undefined)).toBe(false);
    expect(getDefaultFipsEnabled(undefined, policyWithFipsAgents())).toBe(false);
    expect(getDefaultFipsEnabled(false, policyWithFipsAgents(0))).toBe(false);
  });
});

describe('getFipsSupportedPlatforms', () => {
  it('returns the Fleet Server FIPS platforms when the policy needs --install-servers', () => {
    expect(getFipsSupportedPlatforms(true)).toBe(FLEET_SERVER_FIPS_SUPPORTED_PLATFORMS);
    expect(getFipsSupportedPlatforms(true)).not.toContain('mac_x86_64');
  });

  it('returns all FIPS platforms otherwise', () => {
    expect(getFipsSupportedPlatforms(false)).toBe(FIPS_SUPPORTED_PLATFORMS);
  });
});
