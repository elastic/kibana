/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentPolicy, PackagePolicy } from '../../../types';
import { FIPS_SUPPORTED_PLATFORMS } from '../../../hooks';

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
  const policiesWithInputs = (...types: string[]) =>
    types.map((type, index) => ({ id: `policy-${index}`, inputs: [{ type }] })) as PackagePolicy[];

  it('returns all FIPS platforms when no server component is needed', () => {
    expect(getFipsSupportedPlatforms([])).toEqual(FIPS_SUPPORTED_PLATFORMS);
    expect(getFipsSupportedPlatforms(policiesWithInputs('logfile'))).toEqual(
      FIPS_SUPPORTED_PLATFORMS
    );
  });

  it('returns Linux and Windows for Fleet Server', () => {
    expect(getFipsSupportedPlatforms(policiesWithInputs('fleet-server'))).toEqual([
      'linux_aarch64',
      'linux_x86_64',
      'windows',
      'windows_arm64',
    ]);
  });

  it('returns Linux only for APM, alone or with Fleet Server', () => {
    expect(getFipsSupportedPlatforms(policiesWithInputs('apm'))).toEqual([
      'linux_aarch64',
      'linux_x86_64',
    ]);
    expect(getFipsSupportedPlatforms(policiesWithInputs('fleet-server', 'apm'))).toEqual([
      'linux_aarch64',
      'linux_x86_64',
    ]);
  });

  it('returns no platform for Cloudbeat, which has no FIPS build', () => {
    expect(getFipsSupportedPlatforms(policiesWithInputs('cloudbeat/cis_k8s'))).toEqual([]);
    expect(getFipsSupportedPlatforms(policiesWithInputs('apm', 'cloudbeat'))).toEqual([]);
  });
});
