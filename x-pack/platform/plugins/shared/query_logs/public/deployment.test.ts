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

  it('treats cloud disabled as self-managed', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: false,
        isServerlessEnabled: false,
      })
    ).toBe('selfManaged');
  });

  it('returns ech only when the hosted flag is set', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: false,
        isEce: false,
        isElasticCloudHosted: true,
      })
    ).toBe('ech');
  });

  it('hides the page on serverless', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: true,
        isElasticCloudHosted: false,
      })
    ).toBeUndefined();
  });

  it('hides the page when cloud is enabled but this is not an ECH deployment', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: false,
        isEce: false,
        isElasticCloudHosted: false,
      })
    ).toBeUndefined();
  });

  it('hides the page on ece', () => {
    expect(
      getInScopeDeployment({
        isCloudEnabled: true,
        isServerlessEnabled: false,
        isEce: true,
      })
    ).toBeUndefined();
  });
});
