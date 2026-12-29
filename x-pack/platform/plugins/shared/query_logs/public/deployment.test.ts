/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInScopeDeployment } from './deployment';

describe('getInScopeDeployment', () => {
  it('treats a missing cloud plugin as self-managed', () => {
    expect(getInScopeDeployment()).toBe('selfManaged');
  });

  it('treats a Kibana without a cloud id as self-managed', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: false,
        isServerlessEnabled: false,
      })
    ).toBe('selfManaged');
  });

  it('returns ech for a SaaS deployment marked hosted', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: false,
        isEce: false,
        isElasticCloudHosted: true,
      })
    ).toBe('ech');
  });

  it('returns ech when a hosted deployment is also inferred to be ECE', () => {
    // Cloud leaves isSaasContainer unset, so Kibana reports isEce. The pull request deployment still sets the hosted flag.
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: false,
        isEce: true,
        isElasticCloudHosted: true,
      })
    ).toBe('ech');
  });

  it('hides a serverless project even when the hosted flag is set', () => {
    // Cloud does not set the hosted flag on serverless. This locks the check order if it ever does.
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: true,
        isElasticCloudHosted: true,
      })
    ).toBeUndefined();
  });

  it('hides a SaaS deployment that is not marked hosted', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: false,
        isEce: false,
        isElasticCloudHosted: false,
      })
    ).toBeUndefined();
  });

  it('hides ECE when the hosted flag is unset', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: false,
        isEce: true,
      })
    ).toBeUndefined();
  });
});
